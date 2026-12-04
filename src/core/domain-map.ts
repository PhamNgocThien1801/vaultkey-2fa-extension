const MULTI_LEVEL_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'com.vn',
  'net.vn',
  'org.vn',
  'edu.vn',
  'gov.vn',
  'com.au',
  'net.au',
  'org.au',
  'co.jp',
  'ne.jp',
  'or.jp',
  'com.br',
  'com.sg',
  'com.tw',
  'com.hk',
  'com.cn',
  'co.kr',
  'co.in',
  'co.id',
  'co.th',
  'com.my',
  'com.ph',
  'com.mx',
  'com.tr',
  'com.pl',
]);

export function extractRegistrableDomain(hostname: string): string {
  const clean = hostname.trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!clean) return '';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean) || clean === 'localhost') {
    return clean;
  }
  const parts = clean.split('.');
  if (parts.length <= 2) return clean;
  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (MULTI_LEVEL_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return `${parts[parts.length - 3]}.${lastTwo}`;
  }
  return lastTwo;
}

interface IssuerDomainRule {
  keywords: string[];
  domains: string[];
}

const ISSUER_DOMAIN_RULES: IssuerDomainRule[] = [
  { keywords: ['google', 'gmail', 'youtube', 'workspace'], domains: ['google.com', 'accounts.google.com', 'youtube.com'] },
  { keywords: ['github'], domains: ['github.com'] },
  { keywords: ['gitlab'], domains: ['gitlab.com'] },
  { keywords: ['bitbucket'], domains: ['bitbucket.org', 'id.atlassian.com'] },
  { keywords: ['atlassian', 'jira', 'confluence', 'trello'], domains: ['atlassian.com', 'id.atlassian.com', 'trello.com'] },
  { keywords: ['microsoft', 'office', 'azure', 'live', 'outlook', 'hotmail', 'xbox'], domains: ['microsoft.com', 'login.microsoftonline.com', 'live.com', 'login.live.com'] },
  { keywords: ['facebook', 'meta'], domains: ['facebook.com', 'meta.com', 'business.facebook.com'] },
  { keywords: ['instagram'], domains: ['instagram.com'] },
  { keywords: ['discord'], domains: ['discord.com'] },
  { keywords: ['aws', 'amazon web services'], domains: ['aws.amazon.com', 'signin.aws.amazon.com', 'console.aws.amazon.com', 'amazon.com'] },
  { keywords: ['amazon'], domains: ['amazon.com', 'amazon.co.jp', 'amazon.co.uk'] },
  { keywords: ['cloudflare'], domains: ['cloudflare.com', 'dash.cloudflare.com'] },
  { keywords: ['digitalocean'], domains: ['digitalocean.com', 'cloud.digitalocean.com'] },
  { keywords: ['vercel'], domains: ['vercel.com'] },
  { keywords: ['netlify'], domains: ['netlify.com', 'app.netlify.com'] },
  { keywords: ['supabase'], domains: ['supabase.com'] },
  { keywords: ['render'], domains: ['render.com', 'dashboard.render.com'] },
  { keywords: ['heroku'], domains: ['heroku.com', 'id.heroku.com'] },
  { keywords: ['railway'], domains: ['railway.app', 'railway.com'] },
  { keywords: ['fly.io', 'fly'], domains: ['fly.io'] },
  { keywords: ['binance'], domains: ['binance.com'] },
  { keywords: ['okx'], domains: ['okx.com'] },
  { keywords: ['bybit'], domains: ['bybit.com'] },
  { keywords: ['coinbase'], domains: ['coinbase.com', 'login.coinbase.com'] },
  { keywords: ['kraken'], domains: ['kraken.com'] },
  { keywords: ['kucoin'], domains: ['kucoin.com'] },
  { keywords: ['bitget'], domains: ['bitget.com'] },
  { keywords: ['gate.io', 'gateio'], domains: ['gate.io'] },
  { keywords: ['mexc'], domains: ['mexc.com'] },
  { keywords: ['shopee'], domains: ['shopee.vn', 'shopee.com', 'banhang.shopee.vn', 'seller.shopee.vn'] },
  { keywords: ['lazada'], domains: ['lazada.vn', 'lazada.com'] },
  { keywords: ['tiktok'], domains: ['tiktok.com', 'seller-vn.tiktok.com'] },
  { keywords: ['twitter', 'x.com'], domains: ['x.com', 'twitter.com'] },
  { keywords: ['reddit'], domains: ['reddit.com'] },
  { keywords: ['linkedin'], domains: ['linkedin.com'] },
  { keywords: ['slack'], domains: ['slack.com'] },
  { keywords: ['notion'], domains: ['notion.so', 'notion.com'] },
  { keywords: ['figma'], domains: ['figma.com'] },
  { keywords: ['linear'], domains: ['linear.app'] },
  { keywords: ['stripe'], domains: ['stripe.com', 'dashboard.stripe.com'] },
  { keywords: ['paypal'], domains: ['paypal.com'] },
  { keywords: ['wise'], domains: ['wise.com'] },
  { keywords: ['payoneer'], domains: ['payoneer.com'] },
  { keywords: ['steam'], domains: ['steampowered.com', 'store.steampowered.com', 'steamcommunity.com'] },
  { keywords: ['epic games', 'epicgames'], domains: ['epicgames.com'] },
  { keywords: ['riot'], domains: ['riotgames.com', 'auth.riotgames.com'] },
  { keywords: ['blizzard', 'battle.net'], domains: ['battle.net', 'blizzard.com'] },
  { keywords: ['twitch'], domains: ['twitch.tv'] },
  { keywords: ['apple', 'icloud'], domains: ['apple.com', 'icloud.com', 'idmsa.apple.com'] },
  { keywords: ['dropbox'], domains: ['dropbox.com'] },
  { keywords: ['proton', 'protonmail'], domains: ['proton.me', 'account.proton.me', 'protonmail.com'] },
  { keywords: ['bitwarden'], domains: ['bitwarden.com', 'vault.bitwarden.com'] },
  { keywords: ['1password'], domains: ['1password.com'] },
  { keywords: ['namecheap'], domains: ['namecheap.com'] },
  { keywords: ['godaddy'], domains: ['godaddy.com', 'sso.godaddy.com'] },
  { keywords: ['porkbun'], domains: ['porkbun.com'] },
  { keywords: ['openai', 'chatgpt'], domains: ['openai.com', 'auth.openai.com', 'chatgpt.com'] },
  { keywords: ['anthropic', 'claude'], domains: ['anthropic.com', 'claude.ai', 'console.anthropic.com'] },
  { keywords: ['npm'], domains: ['npmjs.com'] },
  { keywords: ['pypi'], domains: ['pypi.org'] },
  { keywords: ['docker'], domains: ['docker.com', 'hub.docker.com', 'login.docker.com'] },
  { keywords: ['tailscale'], domains: ['tailscale.com', 'login.tailscale.com'] },
  { keywords: ['zoom'], domains: ['zoom.us'] },
  { keywords: ['adobe'], domains: ['adobe.com', 'auth.services.adobe.com'] },
  { keywords: ['shopify'], domains: ['shopify.com', 'accounts.shopify.com'] },
  { keywords: ['wordpress'], domains: ['wordpress.com'] },
  { keywords: ['zoho'], domains: ['zoho.com', 'accounts.zoho.com'] },
  { keywords: ['zalo'], domains: ['zalo.me', 'id.zalo.me'] },
  { keywords: ['vultr'], domains: ['vultr.com', 'my.vultr.com'] },
  { keywords: ['linode', 'akamai'], domains: ['linode.com', 'login.linode.com'] },
  { keywords: ['hetzner'], domains: ['hetzner.com', 'accounts.hetzner.com'] },
  { keywords: ['ovh'], domains: ['ovh.com', 'ovhcloud.com'] },
  { keywords: ['sentry'], domains: ['sentry.io'] },
  { keywords: ['datadog'], domains: ['datadoghq.com'] },
  { keywords: ['grafana'], domains: ['grafana.com'] },
  { keywords: ['hugging face', 'huggingface'], domains: ['huggingface.co'] },
  { keywords: ['cursor'], domains: ['cursor.com', 'authenticator.cursor.sh'] },
  { keywords: ['mongodb', 'atlas'], domains: ['mongodb.com', 'account.mongodb.com'] },
  { keywords: ['twilio'], domains: ['twilio.com', 'login.twilio.com'] },
  { keywords: ['sendgrid'], domains: ['sendgrid.com', 'app.sendgrid.com'] },
  { keywords: ['roblox'], domains: ['roblox.com'] },
  { keywords: ['sony', 'playstation'], domains: ['playstation.com', 'sonyentertainmentnetwork.com'] },
  { keywords: ['nintendo'], domains: ['nintendo.com', 'accounts.nintendo.com'] },
  { keywords: ['oracle'], domains: ['oracle.com', 'login.oracle.com'] },
  { keywords: ['ibm'], domains: ['ibm.com', 'login.ibm.com'] },
  { keywords: ['salesforce'], domains: ['salesforce.com', 'login.salesforce.com'] },
  { keywords: ['hubspot'], domains: ['hubspot.com', 'app.hubspot.com'] },
];

export function inferDomainsForIssuer(issuer: string, account = ''): string[] {
  const normIssuer = issuer.trim().toLowerCase();
  const found = new Set<string>();

  // If issuer looks like a domain itself (e.g. "git.company.com" or "example.org")
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(normIssuer)) {
    found.add(normIssuer);
    found.add(extractRegistrableDomain(normIssuer));
  }

  for (const rule of ISSUER_DOMAIN_RULES) {
    if (rule.keywords.some((kw) => normIssuer === kw || normIssuer.includes(kw))) {
      for (const d of rule.domains) {
        found.add(d);
      }
    }
  }

  // Also check if account email is on a custom corporate domain (skip generic email providers)
  const genericMail = new Set([
    'gmail.com',
    'googlemail.com',
    'outlook.com',
    'hotmail.com',
    'live.com',
    'yahoo.com',
    'icloud.com',
    'proton.me',
    'protonmail.com',
  ]);
  const atIdx = account.indexOf('@');
  if (atIdx !== -1 && found.size === 0) {
    const emailDomain = account.slice(atIdx + 1).trim().toLowerCase();
    if (emailDomain.includes('.') && !genericMail.has(emailDomain)) {
      found.add(extractRegistrableDomain(emailDomain));
    }
  }

  return Array.from(found);
}
