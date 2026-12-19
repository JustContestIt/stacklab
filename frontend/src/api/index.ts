import { HttpApi } from "./http";
import { MockApi } from "./mock";
import type { StackLabApi } from "./types";

/**
 * Live backend when VITE_API_URL is set (or ?api=<url> in the page URL), otherwise the in-browser mock.
 * ?mock forces the mock even if an API URL is configured.
 */
export function createApi(): StackLabApi {
  const params = new URLSearchParams(location.search);
  const url = params.get("api") ?? import.meta.env.VITE_API_URL;
  if (url && !params.has("mock")) return new HttpApi(url, import.meta.env.VITE_WS_URL);
  return new MockApi();
}

export type * from "./types";
