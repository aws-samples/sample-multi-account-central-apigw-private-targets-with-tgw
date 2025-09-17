import { AppConfig } from '../types/config';

export function validateConfig(config: AppConfig): void {
  // Validate top level fields
  if (!config.region) {
    throw new Error('Region is not defined in config');
  }

  // Validate CIDRs
  if (
    !config.cidrs.serviceA ||
    !config.cidrs.serviceB ||
    !config.cidrs.centralAPI
  ) {
    throw new Error('All CIDR values must be defined in config');
  }

  // Validate params
  const { tgw, svcANLB, svcBNLB } = config.params;
  if (!tgw.paramId || !tgw.param) {
    throw new Error('Interface endpoint parameters must be defined in config');
  }
  if (!svcANLB.paramId || !svcANLB.param) {
    throw new Error('Service A URI parameters must be defined in config');
  }
  if (!svcBNLB.paramId || !svcBNLB.param) {
    throw new Error('Service B URI parameters must be defined in config');
  }

  // Validate tags
  if (!config.tags.length) {
    throw new Error('At least one tag must be defined in config');
  }
  for (const tag of config.tags) {
    if (!tag.key || !tag.value) {
      throw new Error('All tags must have both key and value defined');
    }
  }

  // Validate stack configurations
  const validateStack = (name: string, stack: { account: string }) => {
    if (stack.account === undefined || stack.account === null) {
      throw new Error(`Account is not defined for ${name} stack`);
    }
  };

  const validateApiGwStack = (
    name: string,
    stack: { account: string; stage: string; apiDescription: string }
  ) => {
    if (stack.account === undefined || stack.account === null) {
      throw new Error(`Account is not defined for ${name} stack`);
    }
    if (!stack.stage) {
      throw new Error(`Stage is not defined for ${name} stack`);
    }
    if (!stack.apiDescription) {
      throw new Error(`API description is not defined for ${name} stack`);
    }
  };

  validateStack('Service A', config.stacks.serviceA);
  validateStack('Service B', config.stacks.serviceB);
  validateApiGwStack('Central API', config.stacks.centralAPI);
  validateStack('TGW', config.stacks.tgw);
}
