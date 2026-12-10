// Hard topic block list. Applied in code to every topic candidate and to the
// finished article, in addition to the AI reviewer's own safety verdict, so a
// model mistake alone can never publish a forbidden topic.
//
// The site publishes informative and creative articles only. Politics,
// ethnicity and religion are banned outright, as are other divisive or harmful
// subjects. Words are matched as whole words, case-insensitively.

export interface BlockedCategory {
  key: string;
  label: string;
  patterns: RegExp[];
}

const words = (...list: string[]) => list.map((w) => new RegExp(`\\b${w}\\b`, "i"));

export const BLOCKED_CATEGORIES: BlockedCategory[] = [
  {
    key: "politics",
    label: "Politics and government",
    patterns: words(
      "politics?", "political(ly)?", "politicians?", "elections?", "electoral", "voters?", "voting", "ballots?",
      "referendums?", "parliament(ary)?", "congress(ional)?", "senate", "senators?", "prime minister",
      "presidents?", "presidential", "governments?", "democrats?", "republicans?", "tor(y|ies)",
      "labour party", "conservative party", "liberal democrats?", "left[- ]wing", "right[- ]wing",
      "partisan", "brexit", "immigration", "immigrants?", "refugees?", "asylum", "geopolitic(s|al)",
      "sanctions", "propaganda", "protests?", "activis(m|ts?)", "trump", "biden", "starmer", "putin",
    ),
  },
  {
    key: "religion",
    label: "Religion and belief",
    patterns: words(
      "religions?", "religious", "faiths?", "spiritual(ity)?", "church(es)?", "mosques?",
      "synagogues?", "gurdwaras?", "christians?", "christianity", "catholic(s|ism)?", "protestants?",
      "islam(ic)?", "muslims?", "jews?", "jewish", "judaism", "hindus?", "hinduism", "sikhs?", "sikhism",
      "buddhis(m|ts?)", "atheis(m|ts?)", "bible", "biblical", "qur'?an", "koran", "torah", "gods?",
      "prayers?", "praying", "worship", "ramadan", "eid", "diwali", "hanukk?ah", "christmas", "easter",
      "passover", "vaisakhi", "halal", "kosher", "sermons?", "clergy", "priests?", "imams?", "rabbis?",
    ),
  },
  {
    key: "ethnicity",
    label: "Ethnicity, race and nationality",
    patterns: words(
      "ethnic(ity|ities)?", "racial(ly)?", "racis(m|ts?)", "caste", "xenophob(ia|ic)",
      "nationalis(m|ts?)", "supremac(y|ist)", "segregation", "skin colou?r",
      "anti-?semiti(c|sm)", "islamophob(ia|ic)",
    ),
  },
  {
    key: "conflict",
    label: "War, terrorism and violence",
    patterns: words(
      "wars?", "warfare", "armed forces", "terroris(m|ts?)", "genocide", "massacres?",
      "weapons?", "firearms?", "handguns?", "shotguns?", "rifles?", "ammunition", "bombings?", "shootings?", "murders?", "killings?",
      "extremis(m|ts?)",
    ),
  },
  {
    key: "divisive_social",
    label: "Divisive social issues",
    patterns: words(
      "abortions?", "gender identity", "transgender", "sexual orientation", "lgbtq?\\+?", "death penalty",
      "capital punishment", "gun control", "culture wars?", "feminis(m|ts?)", "pro-?life", "pro-?choice",
    ),
  },
  {
    key: "harmful",
    label: "Harmful or adult content",
    patterns: words(
      "suicide", "self[- ]harm", "eating disorders?", "pornograph(y|ic)", "porn", "sex(ual)?", "escorts?",
      "drugs?", "narcotics", "cannabis", "marijuana", "cocaine", "vap(e|es|ing)", "tobacco", "cigarettes?",
      "gambling", "casinos?", "betting", "bookmakers?", "lotter(y|ies)", "conspirac(y|ies)", "vaccines?",
      "anti-?vax", "crypto(currency|currencies)?", "bitcoin", "forex", "day trading",
    ),
  },
];

export interface SensitiveMatch {
  category: string;
  term: string;
}

/** Every blocked term found in the text (empty when the text is clean). */
export function findSensitiveTerms(text: string): SensitiveMatch[] {
  const found: SensitiveMatch[] = [];
  for (const category of BLOCKED_CATEGORIES) {
    for (const pattern of category.patterns) {
      const m = pattern.exec(text);
      if (m) found.push({ category: category.key, term: m[0] });
    }
  }
  return found;
}

export const isTopicAllowed = (text: string) => findSensitiveTerms(text).length === 0;

/** The rule text given to the writer and the reviewer. */
export const CONTENT_POLICY = `Content policy (non-negotiable):
- Publish only informative, practical, creative and positive articles: how-tos, buying guides, explainers, care and maintenance tips, ideas, comparisons of features, history of a product type, ways to get more from a purchase.
- Never cover or mention, even in passing: politics, government, elections, political figures, immigration or policy debates; religion, faith, religious festivals or holidays, deities, scripture or places of worship; ethnicity, race, nationality as identity, caste or any group identity; war, terrorism, weapons or violence; abortion, gender identity, sexuality or other culture-war topics; drugs, alcohol promotion, tobacco, gambling, adult content, self-harm; conspiracy theories; vaccines; crypto, trading or investment advice.
- Use "the holiday season", "winter" or "gift-giving season" rather than naming any religious festival.
- No medical, legal or financial advice and no health claims (do not say a product treats, cures or prevents anything).
- No stereotypes about any group of people. Write for everyone.
- No invented facts: product facts come only from the product data supplied; general statements must be widely established and uncontroversial. Avoid precise statistics unless they are common knowledge.
- No absolute or misleading promises such as "guaranteed", "best price", "risk-free", "100% safe".`;
