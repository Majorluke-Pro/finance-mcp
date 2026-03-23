/**
 * categorizer.js — keyword-based transaction auto-categorization
 *
 * Maps merchant/description keywords → category names.
 * Covers ~200 common merchants and patterns across major categories.
 */

const RULES = [
  // ── Groceries ────────────────────────────────────────────────────────────
  {
    category: "Groceries",
    keywords: [
      "walmart", "target", "kroger", "safeway", "albertsons", "whole foods",
      "trader joe", "publix", "aldi", "costco", "sam's club", "food lion",
      "giant", "wegmans", "meijer", "stop & shop", "harris teeter", "sprouts",
      "piggly wiggly", "heb ", "winco", "fresh market", "grocery", "supermarket",
      "woolworths", "coles", "sainsbury", "tesco", "waitrose", "asda", "lidl",
      "checkers", "pick n pay", "spar ", "makro", "checkers sixty60",
    ],
  },

  // ── Dining & Restaurants ─────────────────────────────────────────────────
  {
    category: "Dining",
    keywords: [
      "mcdonald", "starbucks", "subway", "chick-fil-a", "taco bell", "burger king",
      "wendy's", "domino", "pizza hut", "chipotle", "panera", "dunkin", "kfc",
      "popeyes", "five guys", "in-n-out", "shake shack", "wingstop", "jamba",
      "papa john", "little caesar", "dairy queen", "sonic drive", "arby",
      "grubhub", "doordash", "uber eats", "postmates", "seamless", "caviar",
      "instacart eats", "deliveroo", "restaurant", "cafe ", "coffee", "bistro",
      "diner", "grill ", "sushi", "ramen", "noodle", "steakhouse", "pizzeria",
      "mr price food", "ocean basket", "spur steak",
    ],
  },

  // ── Transport ─────────────────────────────────────────────────────────────
  {
    category: "Transport",
    keywords: [
      "uber ", "lyft", "taxi", "grab ", "bolt ", "via ride",
      "shell", "bp ", "chevron", "exxon", "mobil", "sunoco", "76 gas",
      "circle k", "speedway", "wawa gas", "marathon gas", "casey's",
      "mta ", "metro ", "bart ", "septa", "mbta", "wmata", "cta ",
      "amtrak", "greyhound", "megabus", "transit", "parking", "tollway",
      "ezpass", "sunpass", "fastrak", "zipcar", "enterprise rent",
      "hertz ", "avis ", "budget car", "national car",
      "gautrain", "uber eats is excluded",
    ],
  },

  // ── Fuel ─────────────────────────────────────────────────────────────────
  {
    category: "Fuel",
    keywords: [
      "petrol", "diesel", "fuel", "engen", "sasol ", "total ", "caltex",
      "galp ", "repsol",
    ],
  },

  // ── Utilities ─────────────────────────────────────────────────────────────
  {
    category: "Utilities",
    keywords: [
      "electric", "electricity", "eskom", "utility", "water bill",
      "gas bill", "national grid", "pge ", "con edison", "duke energy",
      "southern company", "xcel energy", "dominion energy",
      "garbage", "sewage", "waste management", "republic services",
    ],
  },

  // ── Internet & Phone ──────────────────────────────────────────────────────
  {
    category: "Internet & Phone",
    keywords: [
      "verizon", "at&t", "t-mobile", "sprint", "xfinity", "comcast",
      "spectrum", "cox comm", "dish network", "directv", "centurylink",
      "vodacom", "mtn ", "telkom", "rain ", "fibre", "fiber",
      "internet", "mobile plan", "cellular", "boost mobile",
    ],
  },

  // ── Subscriptions ──────────────────────────────────────────────────────────
  {
    category: "Subscriptions",
    keywords: [
      "netflix", "spotify", "apple one", "apple music", "apple tv",
      "disney+", "hulu ", "hbo ", "paramount+", "peacock", "amazon prime",
      "youtube premium", "google one", "icloud", "dropbox", "adobe",
      "microsoft 365", "office 365", "canva ", "figma ", "notion ",
      "slack ", "zoom ", "subscription", "membership",
    ],
  },

  // ── Health & Medical ──────────────────────────────────────────────────────
  {
    category: "Health",
    keywords: [
      "pharmacy", "cvs ", "walgreens", "rite aid", "duane reade",
      "doctor", "dentist", "optometrist", "hospital", "clinic",
      "medical", "health", "insurance", "anthem", "united health",
      "blue cross", "cigna", "aetna", "humana", "gym ", "fitness",
      "planet fitness", "equinox", "anytime fitness", "ymca",
      "life fitness", "virgin active", "wellness",
    ],
  },

  // ── Shopping ─────────────────────────────────────────────────────────────
  {
    category: "Shopping",
    keywords: [
      "amazon", "ebay", "etsy", "aliexpress", "shein", "wish ",
      "h&m ", "zara ", "gap ", "old navy", "banana republic",
      "nordstrom", "macy's", "bloomingdale", "saks", "neiman marcus",
      "tj maxx", "marshalls", "ross store", "burlington", "kohls",
      "j.crew", "uniqlo", "nike ", "adidas", "footlocker",
      "best buy", "apple store", "microsoft store", "b&h photo",
      "home depot", "lowe's", "ikea ", "wayfair", "overstock",
      "woolies clothing", "mr price", "truworths", "foschini",
    ],
  },

  // ── Entertainment ─────────────────────────────────────────────────────────
  {
    category: "Entertainment",
    keywords: [
      "cinema", "theater", "theatre", "movie", "amc ", "regal", "cinemark",
      "steam ", "playstation", "xbox ", "nintendo", "gaming",
      "ticketmaster", "live nation", "eventbrite", "concert", "festival",
      "bowling", "minigolf", "arcade", "escape room",
      "ster-kinekor", "nu metro",
    ],
  },

  // ── Travel ────────────────────────────────────────────────────────────────
  {
    category: "Travel",
    keywords: [
      "airbnb", "vrbo", "hotel", "marriott", "hilton", "hyatt",
      "ihg ", "wyndham", "choice hotel", "best western", "holiday inn",
      "airfare", "airline", "delta ", "american air", "united air",
      "southwest air", "jetblue", "spirit air", "frontier air",
      "alaska air", "british airways", "lufthansa", "emirates",
      "klm ", "air france", "expedia", "booking.com", "priceline",
      "kayak ", "trivago", "flight",
      "safair ", "comair ", "flysafair",
    ],
  },

  // ── Education ─────────────────────────────────────────────────────────────
  {
    category: "Education",
    keywords: [
      "udemy", "coursera", "skillshare", "linkedin learning", "pluralsight",
      "duolingo", "babbel", "tuition", "university", "college", "school fee",
      "textbook", "chegg", "bookstore",
    ],
  },

  // ── Income / Transfers ────────────────────────────────────────────────────
  {
    category: "Income",
    keywords: [
      "payroll", "salary", "direct deposit", "paychex", "adp pay",
      "zelle pay", "venmo pay", "cashapp pay", "paypal payment received",
      "dividend", "interest earned", "refund",
    ],
  },

  // ── Financial ─────────────────────────────────────────────────────────────
  {
    category: "Financial",
    keywords: [
      "transfer to", "transfer from", "atm withdrawal", "wire transfer",
      "investment", "brokerage", "fidelity", "schwab", "vanguard",
      "robinhood", "coinbase", "bank fee", "service charge", "overdraft",
      "late fee", "interest charge", "loan payment", "mortgage",
    ],
  },
];

// Build a flat lookup: lowercase keyword → category
const LOOKUP = new Map();
for (const rule of RULES) {
  for (const kw of rule.keywords) {
    LOOKUP.set(kw.toLowerCase().trim(), rule.category);
  }
}

/**
 * autoCategory(description) → category string
 * Returns "Uncategorized" if no match found.
 */
export function autoCategory(description) {
  if (!description) return "Uncategorized";
  const lower = description.toLowerCase();
  for (const [keyword, category] of LOOKUP.entries()) {
    if (lower.includes(keyword)) return category;
  }
  return "Uncategorized";
}
