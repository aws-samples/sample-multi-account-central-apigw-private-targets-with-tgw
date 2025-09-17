import { IVpc, Peer, Port, SecurityGroup } from 'aws-cdk-lib/aws-ec2';
import { Cluster } from 'aws-cdk-lib/aws-ecs';
import { Construct } from 'constructs';
import {
  ApplicationLoadBalancedFargateService,
  NetworkLoadBalancedFargateService,
} from 'aws-cdk-lib/aws-ecs-patterns';
import { ContainerImage } from 'aws-cdk-lib/aws-ecs';
import { NetworkLoadBalancer } from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import { Bucket } from 'aws-cdk-lib/aws-s3';
import { RemovalPolicy } from 'aws-cdk-lib';

export interface FargateServiceProps {
  readonly vpc: IVpc;
  readonly loadbalancerType: 'ALB' | 'NLB';
  readonly sourceCidr?: string;
}

export class FargateService extends Construct {
  public readonly fargateService:
    | ApplicationLoadBalancedFargateService
    | NetworkLoadBalancedFargateService;

  constructor(scope: Construct, id: string, props: FargateServiceProps) {
    super(scope, id);

    // Function to create Fargate with an ALB
    const createALBFargateService = (
      cluster: Cluster
    ): ApplicationLoadBalancedFargateService => {
      const albFargateService = new ApplicationLoadBalancedFargateService(
        this,
        'ALBFargateService',
        {
          cluster: cluster,
          cpu: 512,
          memoryLimitMiB: 2048,
          desiredCount: 1,
          minHealthyPercent: 100,
          taskImageOptions: {
            image: ContainerImage.fromRegistry(
              'public.ecr.aws/bstraehle/rest-api:latest'
            ),
          },
          publicLoadBalancer: false,
          openListener: false,
        }
      );

      albFargateService.targetGroup.configureHealthCheck({
        path: '/Demo',
        port: '80',
      });

      // S3 Bucket for access logs
      const albAccessLogs = new Bucket(this, 'AlbAccessLogS3', {
        removalPolicy: RemovalPolicy.DESTROY,
        autoDeleteObjects: true,
        enforceSSL: true,
      });

      // Access logs for load balancer
      albFargateService.loadBalancer.logAccessLogs(albAccessLogs);

      return albFargateService;
    };

    // Function to create Fargate with an NLB
    const createNLBFargateService = (
      cluster: Cluster,
      vpc: IVpc
    ): NetworkLoadBalancedFargateService => {
      // Create security group for the NLB
      const securityGroupNLB = new SecurityGroup(this, 'NLBSecurityGroup', {
        vpc: vpc,
        allowAllOutbound: true,
      });

      // Restrict ingress to the internal load balancer to the provided source cidr otherwise use any IPv4 address
      if (!props.sourceCidr) {
        throw new Error(
          'A source Cidr should be specified for the Network Load Balancer Fargate Service'
        );
      }

      securityGroupNLB.addIngressRule(
        Peer.ipv4(props.sourceCidr),
        Port.tcp(80)
      );

      // Create Network Load Balancer
      const nlb = new NetworkLoadBalancer(this, 'FargateNLB', {
        vpc: vpc,
        enforceSecurityGroupInboundRulesOnPrivateLinkTraffic: false,
        securityGroups: [securityGroupNLB],
        internetFacing: false,
        crossZoneEnabled: true,
      });

      // S3 Bucket for access logs
      const nlbAccessLogs = new Bucket(this, 'NlbAccessLogS3', {
        removalPolicy: RemovalPolicy.DESTROY,
        autoDeleteObjects: true,
        enforceSSL: true,
      });

      nlb.logAccessLogs(nlbAccessLogs);

      const nlbFargateService = new NetworkLoadBalancedFargateService(
        this,
        'NLBFargateService',
        {
          cluster,
          cpu: 512,
          memoryLimitMiB: 2048,
          desiredCount: 1,
          minHealthyPercent: 100,
          taskImageOptions: {
            image: ContainerImage.fromRegistry(
              'public.ecr.aws/bstraehle/rest-api:latest'
            ),
          },
          publicLoadBalancer: false,
          loadBalancer: nlb,
        }
      );

      // Adding ingress from the NLB Security Group to the Fargate Service's Security Group
      nlbFargateService.service.connections.allowFrom(
        securityGroupNLB,
        Port.tcp(80)
      );

      return nlbFargateService;
    };

    // Create Fargate for ECS
    const cluster = new Cluster(this, 'ECSCluster', {
      vpc: props.vpc,
    });

    // Create a Fargate Service with an ALB or NLB depending on the prop
    if (props.loadbalancerType === 'ALB') {
      this.fargateService = createALBFargateService(cluster);
    } else if (props.loadbalancerType === 'NLB') {
      this.fargateService = createNLBFargateService(cluster, props.vpc);
    }
  }
}
