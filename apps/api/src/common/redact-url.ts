// P04: calendar feed URLs carry a capability token in the path. Anything that
// logs or forwards a request URL passes it through here first.
const CALENDAR_TOKEN_PATH = /(\/api\/v1\/calendar\/)[^/?#]+/g;

export function redactUrl(url: string | undefined): string | undefined {
  return url?.replace(CALENDAR_TOKEN_PATH, "$1[redacted]");
}

type LoggedRequest = {
  method?: string;
  url?: string;
  hostname?: string;
  ip?: string;
  socket?: { remotePort?: number };
};

// Fastify request serializer: the default fields, with the URL redacted.
export function serializeRequestForLog(request: LoggedRequest) {
  return {
    method: request.method,
    url: redactUrl(request.url),
    host: request.hostname,
    remoteAddress: request.ip,
    remotePort: request.socket?.remotePort,
  };
}
