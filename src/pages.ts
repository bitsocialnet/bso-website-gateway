function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const STYLE = `body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;color:#111;background:#fff}
@media (prefers-color-scheme:dark){body{color:#eee;background:#111}a{color:#8ab4ff}}
code{font-size:.95em}`;

export function errorPage(status: number, title: string, detail: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${status} ${escapeHtml(title)}</title><style>${STYLE}</style></head><body><h1>${status} ${escapeHtml(title)}</h1><p>${escapeHtml(detail)}</p></body></html>`;
}

export function landingPage(baseDomain: string, abuseContact?: string): string {
  const domain = escapeHtml(baseDomain);
  const abuse = abuseContact
    ? `<p>To report abuse, write to <a href="mailto:${escapeHtml(abuseContact)}">${escapeHtml(abuseContact)}</a>.</p>`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${domain}</title><style>${STYLE}</style></head><body>
<h1>${domain}</h1>
<p>Open any <code>.bso</code> website in an ordinary browser: <code>name.bso</code> is at <code>https://name.${domain}/</code>.</p>
<p>Each site is whatever its owner's <code>.bso</code> name points to on chain, loaded from IPFS. This gateway reads the record; it does not control the name or the content. Resolution follows <a href="https://bsips.bitsocial.net/bsip-21">BSIP-21</a>, and any other gateway or a browser with native support can load the same site.</p>
${abuse}
<p><a href="https://github.com/bitsocialnet/bso-website-gateway">Source code</a></p>
</body></html>`;
}
