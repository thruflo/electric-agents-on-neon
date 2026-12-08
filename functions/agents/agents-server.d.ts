// Types for the `./entrypoint` export added by patches/@electric-ax__agents-server@0.6.4.patch (the published
// package exports only the lower-level AgentsHost from its index).
declare module '@electric-ax/agents-server/entrypoint' {
  export interface ElectricAgentsServerOptions {
    durableStreamsUrl?: string;
    durableStreamsBearer?: string;
    postgresUrl: string;
    baseUrl?: string;
    host?: string;
    port?: number;
    webhookSigningKey?: string;
    allowDevPrincipalFallback?: boolean;
    [key: string]: unknown;
  }
  export class ElectricAgentsServer {
    constructor(options: ElectricAgentsServerOptions);
    readonly url: string;
    readonly publicUrl: string;
    start(): Promise<string>;
    stop(): Promise<void>;
    handleRequest(request: Request): Promise<Response>;
  }
  export function resolveElectricAgentsEntrypointOptions(
    env?: Record<string, string | undefined>,
    cwd?: string,
  ): ElectricAgentsServerOptions;
}
