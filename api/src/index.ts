import { handleRequest } from './router';
import { D1Store } from './d1Store';

export interface Env {
  DB: D1Database;
  ACCESS_KEY: string;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    return handleRequest(req, { store: new D1Store(env.DB), accessKey: env.ACCESS_KEY, now: () => new Date() });
  },
};
