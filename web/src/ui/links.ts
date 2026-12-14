// Links to public search pages for a hash. Only links: nothing is sent
// unless the user opens one, and then only the hash, never the file.

const SHA256 = /^[0-9a-f]{64}$/;

export interface SearchLink {
  readonly site: 'malwarebazaar' | 'virustotal';
  readonly label: string;
  readonly href: string;
}

/**
 * Search links for a SHA-256 (lowercase hex). Anything else gets no links:
 * the value goes into a URL, so it must be exactly 64 hex digits.
 */
export function searchLinks(sha256: string): readonly SearchLink[] {
  if (!SHA256.test(sha256)) {
    return [];
  }
  return [
    {
      site: 'malwarebazaar',
      label: 'MalwareBazaar',
      href: `https://bazaar.abuse.ch/browse.php?search=sha256%3A${sha256}`,
    },
    { site: 'virustotal', label: 'VirusTotal', href: `https://www.virustotal.com/gui/search/${sha256}` },
  ];
}
