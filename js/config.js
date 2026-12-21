// Koi Market Wiki: team-wide settings. Everyone gets these; Settings can override them per device.
// Old sign-in client (Ivan's personal Google Cloud project, External/Testing: only listed
// test users could sign in). Devices that saved it are moved to DEFAULTS.clientId on load.
export const RETIRED_CLIENT_IDS = ['903768935571-pk18qlsegs7v7a9ia3srrgidlcj34qcs.apps.googleusercontent.com'];

export const DEFAULTS = {
  // Same Google OAuth client as KMC Tech Status: Google Cloud project "KMC Team Apps"
  // (kmc-team-apps) in the koimarket.com org, Internal, so any koimarket.com account can sign in.
  clientId: '1078461198215-dug5jodil40b56gqq5kcuhi2adqe9tq4.apps.googleusercontent.com',
  // The "00 KOI MARKET WIKI" folder in the Operations Hub. Its Google Docs are the master copy.
  rootFolderId: '1u6o2PVycdv9OqJPLsUL_kgFwfSUOu2aa',
  // Where "Report an issue" goes.
  feedbackEmail: 'ivan@koimarket.com',
  feedbackSlack: '#koi-market-wiki',
};

// Folders that are not wiki sections (brand assets, etc). Matched by folder name.
export const HIDDEN_FOLDERS = ['Brand'];

// Folders only some people can open. Shown with a lock badge to those who can.
export const RESTRICTED_FOLDERS = ['99 Leadership Only'];

// Section tag lines shown on the home grid, by folder name without the number.
export const SECTION_BLURBS = {
  'Reference Library': 'Source manuals, guides and long-form references',
  'Start Here': 'Welcome, setup checklist and your training path',
  'Koi Care': 'Husbandry, water quality, health and quarantine',
  'Retail Store': 'Floor sales, register and guest experience',
  'Online Desk': 'Web orders, shipping and online guest care',
  Service: 'Pond service, openings, closings and field SOPs',
  Systems: 'HubSpot, Jobber, Shopify, Koi IMS, Asana, AI tools',
  'Quick Reference Cards': 'One-page cheat sheets for the counter',
  Policies: 'Returns, boarding, water testing and store rules',
  'Products & Warranty': 'What we sell, how it works, and warranty claims',
  'Leadership Only': 'Restricted to leadership',
};

// Smart-search nicknames. Typing the key also searches the words on the right.
export const SYNONYMS = {
  ims: ['koi ims', 'inventory management system'],
  'front end app': ['shopify inventory app'],
  'frontend app': ['shopify inventory app'],
  'inventory app': ['shopify inventory app'],
  crm: ['hubspot'],
  hubspot: ['crm'],
  jobber: ['service', 'route', 'visit', 'quote'],
  java: ['jobber'],
  quickbooks: ['qbo', 'invoice'],
  qbo: ['quickbooks'],
  ai: ['gemini', 'chatgpt', 'claude', 'perplexity'],
  gpt: ['chatgpt'],
  returns: ['return policy', 'refund'],
  refund: ['returns'],
  warranty: ['claim', 'rma'],
  rma: ['warranty'],
  uv: ['clarifier', 'sterilizer'],
  quarantine: ['acclimate', 'intake'],
  newsletter: ['mailchimp'],
  tasks: ['asana'],
  chat: ['slack'],
};

// Home-page quick picks: tap to search.
export const QUICK_PICKS = ['HubSpot', 'Jobber', 'Shopify', 'Koi IMS', 'Asana', 'Warranty', 'Returns', 'Water testing', 'Quarantine', 'Spring opening'];

// Private usage log (see js/usage.js). Events go to an Apps Script owned by Ivan that appends them
// to a sheet only Ivan can open. Only the owner sees the Usage page.
export const USAGE_CFG = {
  url: '', // Apps Script web app URL, filled in after deployment
  sheetId: '1fFqe05NFlMhgKtd6sW3NikOikGk8G7qCwhPEwS1mkW4',
  owner: 'ivan@koimarket.com',
};
