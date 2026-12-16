// Trusted Types (docs/adr/0012): the page's CSP says
// `require-trusted-types-for 'script'; trusted-types xq-script-url`, so the
// browser refuses plain strings at every sink that loads or runs code:
// innerHTML, script.src, eval, new Worker(url), serviceWorker.register(url)…
// The one policy below is the only way to make a script URL, and it allows
// only this site's own http(s) files. Nothing can create HTML or script text.
//
// Browsers without Trusted Types get the checked string itself.

/** The policy name the CSP allows; any other createPolicy() call fails. */
export const SCRIPT_URL_POLICY = 'xq-script-url';

interface ScriptUrlPolicy {
  createScriptURL(input: string): unknown;
}

interface PolicyFactory {
  createPolicy(name: string, rules: { createScriptURL(input: string): string }): ScriptUrlPolicy;
}

export class ScriptUrlRefused extends TypeError {
  constructor(url: string) {
    super(`script URL not allowed: ${url}`);
    this.name = 'ScriptUrlRefused';
  }
}

/**
 * The absolute URL of a script on this site, or ScriptUrlRefused. Other
 * origins, and blob:, data: and javascript: URLs, are refused.
 */
export function checkScriptUrl(input: string, base: string): string {
  let url: URL;
  try {
    url = new URL(input, base);
  } catch {
    throw new ScriptUrlRefused(input);
  }
  const origin = new URL(base).origin;
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.origin !== origin || url.username !== '' || url.password !== '') {
    throw new ScriptUrlRefused(url.href);
  }
  return url.href;
}

let policy: ScriptUrlPolicy | null = null;

/**
 * A URL that Worker and serviceWorker.register accept under the CSP. The
 * return type says string because that is what those constructors are typed
 * to take; with Trusted Types it is a TrustedScriptURL object.
 */
export function trustedScriptUrl(input: string | URL): string {
  const href = typeof input === 'string' ? input : input.href;
  const factory = (globalThis as { trustedTypes?: PolicyFactory }).trustedTypes;
  if (factory === undefined) {
    return checkScriptUrl(href, document.baseURI);
  }
  policy ??= factory.createPolicy(SCRIPT_URL_POLICY, {
    createScriptURL: (value) => checkScriptUrl(value, document.baseURI),
  });
  return policy.createScriptURL(href) as string;
}
