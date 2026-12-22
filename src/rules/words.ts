// The one word list (item 116): every text on the site calls each thing by these names.
// Code names (overrun, autoBattle) stay; only what a player reads follows this list.
export const WORDS: { say: string; means: string; see?: string; not?: string[] }[] = [
  { say: 'War page, war map', see: 'n-map', means: 'Where the campaign map is and where you give orders. "Nexus Wars" means the whole campaign.', not: ['Nexus Map', 'campaign page', 'theatre'] },
  { say: 'Battle', see: 'n-attack', means: 'A game played with models at the table.' },
  { say: 'Zone battle', see: 'n-detach', means: 'A fight you play in the browser, on a board of zones.' },
  { say: 'Quick battle', see: 'n-detach', means: 'A fight the site works out for you, with no board.', not: ['auto-battle', 'overrun'] },
  { say: 'Attack', see: 'n-attack', means: 'The order to take a sector.', not: ['invasion'] },
  { say: 'Lock in orders', see: 'n-attack', means: 'Your orders are hidden until you lock them in.', not: ['seal', 'submit'] },
  { say: 'Detachment', see: 'n-detach', means: 'One of your forces on the map. Each gets its own order every round.' },
  { say: 'Garrison', see: 'n-attack', means: 'The army the site generates to hold a sector. Its size, in Supply, is the sector\'s difficulty.' },
  { say: 'Siege', see: 'n-attack', means: 'An attack still waiting to be played at the table. The attacker stays outside the sector until it is fought.' },
  { say: 'Supply limit', see: 'n-cap', means: 'The biggest army size in points.', not: ['field cap', 'field size'] },
  { say: 'Requisition Points (RP), Umbra Shards, Materials', see: 'n-shop', means: 'The three things you spend besides Supply.' },
  { say: 'Comatose', means: 'A unit that sits out and can recover. "Dead" is only for a unit that is gone for good.' },
];

/** Words a player should never read; used by the rules text test. */
export const BANNED_WORDS: string[] = WORDS.flatMap((w) => w.not ?? []);
