import { StackProps, Stack, CfnOutput, RemovalPolicy } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import {
  AuthorizationType,
  ConnectionType,
  EndpointType,
  Integration,
  IntegrationType,
  RestApi,
  VpcLink,
} from 'aws-cdk-lib/aws-apigateway';
import {
  NetworkLoadBalancer,
  Protocol,
  TargetType,
} from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import { Peer, Port, SecurityGroup } from 'aws-cdk-lib/aws-ec2';
import { VPC } from './constructs/vpc-with-ssm';
import { TargetGroup } from './constructs/target-group-cr';
import { Bucket } from 'aws-cdk-lib/aws-s3';

export interface ServiceStackProps extends StackProps {
  svcAAccount: string;
  svcAParamName: string;
  svcAParamId: string;
  svcBAccount: string;
  svcBParamName: string;
  svcBParamId: string;
  tgwParamName: string;
  tgwParamId: string;
  tgwAccount: string;
  svcACidr: string;
  svcBCidr: string;
  centralApiCidr: string;
  stage: string;
  apiDescription: string;
}

enum Ports {
  PORT_80 = 80,
  PORT_8081 = 8081,
  PORT_8082 = 8082,
}

export class CentralApiStack extends Stack {
  constructor(scope: Construct, id: string, props: ServiceStackProps) {
    super(scope, id, props);

    // Create VPC for the workload
    const myVPC = new VPC(this, 'MyVPC', {
      cidr: props.centralApiCidr,
      tgwParamId: props.tgwParamId,
      tgwParamName: props.tgwParamName,
      tgwAccount: props.tgwAccount,
      associatedVPCCidrs: [props.svcACidr, props.svcBCidr],
    });

    // Define security group for NLB
    const webSG = new SecurityGroup(this, 'WebSG', {
      vpc: myVPC.vpc,
    });

    webSG.addIngressRule(Peer.anyIpv4(), Port.tcp(Ports.PORT_8081));
    webSG.addIngressRule(Peer.anyIpv4(), Port.tcp(Ports.PORT_8082));

    // Create Network Load Balancer for VPC Link
    const nlb = new NetworkLoadBalancer(this, 'NLB', {
      vpc: myVPC.vpc,
      enforceSecurityGroupInboundRulesOnPrivateLinkTraffic: false,
      securityGroups: [webSG],
      internetFacing: false,
    });

    // S3 Bucket for access logs
    const nlbAccessLogs = new Bucket(this, 'S3ForNlbAccess', {
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
      enforceSSL: true,
    });

    nlb.logAccessLogs(nlbAccessLogs);

    // Custom Resource to add target groups for Service A to NLB
    const nlbTargetsSvcA = new TargetGroup(this, 'NLBTargetsA', {
      nlbARN: nlb.loadBalancerArn,
      ssmARN: `arn:aws:ssm:${myVPC.vpc.env.region}:${props.svcAAccount}:parameter${props.svcAParamName}`,
      tgName: 'ServiceATarget',
      listenerPort: Ports.PORT_8081,
      targetPort: Ports.PORT_80,
      protocol: Protocol.TCP,
      targetType: TargetType.IP,
      vpcId: myVPC.vpc.vpcId,
      accountNumber: this.account,
      tags: props.tags,
    });

    // Custom Resource to add target group for Service B to NLB
    const nlbTargetsSvcB = new TargetGroup(this, 'NLBTargetsB', {
      nlbARN: nlb.loadBalancerArn,
      ssmARN: `arn:aws:ssm:${myVPC.vpc.env.region}:${props.svcBAccount}:parameter${props.svcBParamName}`,
      tgName: 'ServiceBTarget',
      listenerPort: Ports.PORT_8082,
      targetPort: Ports.PORT_80,
      protocol: Protocol.TCP,
      targetType: TargetType.IP,
      vpcId: myVPC.vpc.vpcId,
      accountNumber: this.account,
      tags: props.tags,
    });

    // Adding dependencies to the custom resource
    nlbTargetsSvcA.node.addDependency(nlb);
    nlbTargetsSvcB.node.addDependency(nlb);

    // Create REST API
    const restApi = new RestApi(this, 'CentralApi', {
      description: props.apiDescription,
      endpointConfiguration: {
        types: [EndpointType.REGIONAL],
      },
      deployOptions: {
        stageName: props.stage,
        tracingEnabled: true,
      },
    });

    // Create VPC link
    const vpcLink = new VpcLink(this, 'VpcLink', {
      targets: [nlb],
      vpcLinkName: 'CentralApiVpcLink',
    });

    // Create integrations
    const svcAIntegration = new Integration({
      type: IntegrationType.HTTP_PROXY,
      integrationHttpMethod: 'ANY',
      uri: `http://${nlb.loadBalancerDnsName}:${Ports.PORT_8081}/{proxy}`,
      options: {
        connectionType: ConnectionType.VPC_LINK,
        vpcLink: vpcLink,
        requestParameters: {
          'integration.request.path.proxy': 'method.request.path.proxy',
        },
      },
    });

    const svcBIntegration = new Integration({
      type: IntegrationType.HTTP_PROXY,
      integrationHttpMethod: 'ANY',
      uri: `http://${nlb.loadBalancerDnsName}:${Ports.PORT_8082}/{proxy}`,
      options: {
        connectionType: ConnectionType.VPC_LINK,
        vpcLink: vpcLink,
        requestParameters: {
          'integration.request.path.proxy': 'method.request.path.proxy',
        },
      },
    });

    // Define resource
    const svcAResource = restApi.root.addResource('svca');
    svcAResource.addProxy({
      defaultIntegration: svcAIntegration,
      defaultMethodOptions: {
        authorizationType: AuthorizationType.NONE,
        requestParameters: {
          'method.request.path.proxy': true,
        },
      },
      anyMethod: true,
    });

    const svcBResource = restApi.root.addResource('svcb');
    svcBResource.addProxy({
      defaultIntegration: svcBIntegration,
      defaultMethodOptions: {
        authorizationType: AuthorizationType.NONE,
        requestParameters: {
          'method.request.path.proxy': true,
        },
      },
      anyMethod: true,
    });

    //Outputs
    new CfnOutput(this, 'ServiceAEndpoint', {
      exportName: 'ServiceAEndpoint',
      value: `https://${restApi.restApiId}.execute-api.${this.region}.amazonaws.com/${props.stage}/svca`,
      description: 'Service A API Gateway Endpoint',
    });

    new CfnOutput(this, 'ServiceBEndpoint', {
      exportName: 'ServiceBEndpoint',
      value: `https://${restApi.restApiId}.execute-api.${this.region}.amazonaws.com/${props.stage}/svcb`,
      description: 'Service B API Gateway Endpoint',
    });
  }
}
