// THE PACKS THAT COME INSIDE SSE4, so a listing that needs one says so instead of calling it missing (D-121).
//
// `always`: under every campaign already (the floor in SSE4's crates/sse-pack/pack-contents.json, and the
// packs its packages/shell/src/documents/stack.json opens with). `add`: shipped with the app and added by
// hand from its Packs screen (packs.gm.json samples). None of these is on Explorers. A pack SSE4 gains
// later is simply reported as "not on Explorers" until it is named here.
export interface BuiltInPack { title: string; what: string; how: 'always' | 'add'; licence: string }

const always = (title: string, what: string, licence = 'Apache-2.0'): BuiltInPack => ({ title, what, how: 'always', licence });
const add = (title: string, what: string, licence = 'Apache-2.0'): BuiltInPack => ({ title, what, how: 'add', licence });

export const BUILT_IN_PACKS: ReadonlyMap<string, BuiltInPack> = new Map(Object.entries({
  'sse.base-climate': always('Climate', 'How worlds hold and move heat.'),
  'sse.base-cosmology': always('Galaxies and the cosmic web', 'The physics of the largest scales.'),
  'sse.base-cosmos': always('The home galaxy', 'The galaxy every campaign starts in.'),
  'sse.base-life': always('Life', 'Where life can start and how it spreads.'),
  'sse.base-light': always('Light', 'Starlight, colour and what eyes and cameras see.'),
  'sse.base-manifest': always('Crew and cargo', 'What ships carry.'),
  'sse.base-nav': always('Navigation', 'Routes and travel times.'),
  'sse.base-parts': always('Ship parts', 'The parts the Shipyard starts with.', 'Apache-2.0; stage, engine and launch figures from GCAT are CC BY 4.0 (credited)'),
  'sse.base-physics': always('Physics', 'The physics every world is worked out from.'),
  'sse.base-place': always('Placing worlds', 'Where planets and moons go.'),
  'sse.base-reference': always('The data sheet', 'Measured constants and reference figures.'),
  'sse.base-ships': always('Ships', 'How ships are described and worked out.'),
  'sse.base-small-bodies': always('Small bodies', 'Asteroids, comets and belts.'),
  'sse.base-sol': always('The Solar System', 'The Sun, its planets and their moons.'),
  'sse.base-surface': always('The ground', 'Landforms and surfaces.'),
  'sse.base-tech': always('Future technology', 'Technology beyond today.'),
  'sse.base-time': always('Orbits and ageing stars', 'How orbits and stars change with time.'),
  'sse.base-weather': always('Weather', 'Winds, clouds and storms.'),
  'sse.base-hooks': add('Access labels', 'Labels for who may go where.'),
  'sse.base-resources': add('Resource labels', 'Labels for what a world can supply.'),
  'sse.intrigue': add('Story hooks (intrigue)', 'Story hooks for a game.'),
  'sse.near-future': add('Near future', 'A near future setting.'),
  'sse.space-opera': add('Meridian Reach', 'A space opera setting.'),
  'sse.traveller': add('Traveller', 'Traveller rules and world codes.', 'CC-BY-NC-4.0'),
  'sse.world-hooks': add('World hooks', 'Story hooks for worlds.')
}));
