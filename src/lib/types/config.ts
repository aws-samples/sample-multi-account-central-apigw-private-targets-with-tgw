export interface AppConfig {
  region: string;
  cidrs: {
    serviceA: string;
    serviceB: string;
    centralAPI: string;
  };
  params: {
    tgw: {
      paramId: string;
      param: string;
    };
    svcANLB: {
      paramId: string;
      param: string;
    };
    svcBNLB: {
      paramId: string;
      param: string;
    };
  };
  tags: Array<{
    key: string;
    value: string;
  }>;
  stacks: {
    serviceA: StackConfig;
    serviceB: StackConfig;
    centralAPI: ApiGwStackConfig;
    tgw: StackConfig;
  };
}

export interface StackConfig {
  account: string;
}

export interface ApiGwStackConfig extends StackConfig {
  stage: string;
  apiDescription: string;
}
