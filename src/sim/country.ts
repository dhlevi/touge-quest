import type { Season } from './conditions';

/** Everything about a country that is not how it looks. Colours and plants are in render/palette.ts. */
export type CountryId = 'japan' | 'england' | 'france' | 'germany' | 'italy' | 'canada' | 'usa' | 'mexico' | 'brazil' | 'argentina' | 'egypt' | 'southafrica' | 'saudi' | 'iran' | 'india';
export type Biome = 'japan' | 'moor' | 'alps' | 'mediterranean' | 'boreal' | 'canyon' | 'cactus' | 'tropical' | 'andes' | 'desert' | 'arid' | 'savanna' | 'ghats';
/** What the pass is surfaced with. Mixed has loose stretches. */
export type RoadKind = 'tarmac' | 'mixed' | 'gravel';

/** A quarter of the year. The four chances are per day; what is left is dry. */
export interface Quarter { season: Season; name: string; rain: number; snow: number; ice: number; fog: number }
const q = (season: Season, rain: number, snow: number, ice: number, fog: number, name: string = season): Quarter => ({ season, name, rain, snow, ice, fog });

const CLIMATES = {
  temperate: { warm: 0, year: [q('spring', 0.38, 0, 0, 0.24), q('summer', 0.24, 0, 0, 0.12), q('autumn', 0.38, 0, 0, 0.32), q('winter', 0, 0.4, 0.24, 0.18)] },
  oceanic: { warm: -2, year: [q('spring', 0.5, 0, 0, 0.28), q('summer', 0.4, 0, 0, 0.18), q('autumn', 0.55, 0, 0, 0.4), q('winter', 0.38, 0.12, 0.2, 0.32)] },
  alpine: { warm: -2, year: [q('spring', 0.4, 0, 0, 0.24), q('summer', 0.3, 0, 0, 0.14), q('autumn', 0.36, 0, 0, 0.34), q('winter', 0, 0.5, 0.2, 0.2)] },
  mediterranean: { warm: 3, year: [q('spring', 0.28, 0, 0, 0.16), q('summer', 0.08, 0, 0, 0.05), q('autumn', 0.34, 0, 0, 0.24), q('winter', 0.3, 0.18, 0.1, 0.2)] },
  boreal: { warm: -5, year: [q('spring', 0.24, 0.12, 0.1, 0.24), q('summer', 0.25, 0, 0, 0.14), q('autumn', 0.3, 0.1, 0, 0.32), q('winter', 0, 0.55, 0.28, 0.14)] },
  canyon: { warm: 4, year: [q('spring', 0.15, 0, 0, 0.08), q('summer', 0.14, 0, 0, 0.03), q('autumn', 0.12, 0, 0, 0.12), q('winter', 0, 0.3, 0.16, 0.14)] },
  sierra: { warm: 6, year: [q('spring', 0.05, 0, 0, 0.06, 'dry season'), q('summer', 0.55, 0, 0, 0.18, 'rainy season'), q('autumn', 0.25, 0, 0, 0.24), q('winter', 0.06, 0, 0.04, 0.2, 'cool season')] },
  tropical: { warm: 7, year: [q('spring', 0.35, 0, 0, 0.24), q('summer', 0.62, 0, 0, 0.3, 'rainy season'), q('autumn', 0.4, 0, 0, 0.3), q('winter', 0.14, 0, 0, 0.34, 'dry season')] },
  andean: { warm: -2, year: [q('spring', 0.14, 0, 0, 0.1), q('summer', 0.16, 0, 0, 0.06), q('autumn', 0.14, 0, 0, 0.16), q('winter', 0, 0.4, 0.22, 0.12)] },
  // No winter to speak of, and hardly ever rain. What settles in the valleys is dust.
  desert: { warm: 11, year: [q('spring', 0.05, 0, 0, 0.3, 'windy season'), q('summer', 0, 0, 0, 0.18), q('summer', 0, 0, 0, 0.22, 'high summer'), q('autumn', 0.05, 0, 0, 0.14, 'cool season')] },
  arid: { warm: 5, year: [q('spring', 0.18, 0, 0, 0.12), q('summer', 0.02, 0, 0, 0.18), q('autumn', 0.1, 0, 0, 0.14), q('winter', 0, 0.28, 0.16, 0.12)] },
  savanna: { warm: 6, year: [q('spring', 0.25, 0, 0, 0.12), q('summer', 0.42, 0, 0, 0.12, 'storm season'), q('autumn', 0.15, 0, 0, 0.18), q('winter', 0.03, 0, 0.05, 0.2, 'dry winter')] },
  monsoon: { warm: 8, year: [q('summer', 0.05, 0, 0, 0.05, 'hot season'), q('spring', 0.86, 0, 0, 0.32, 'monsoon'), q('autumn', 0.25, 0, 0, 0.2), q('winter', 0.03, 0, 0, 0.42, 'cool season')] },
} satisfies Record<string, { warm: number; year: Quarter[] }>;

export interface Country {
  id: CountryId;
  name: string;
  continent: string;
  /** Side of the road traffic keeps to. */
  keep: 'left' | 'right';
  mph?: boolean;
  biome: Biome;
  /** Degrees warmer than Japan. */
  warm: number;
  year: Quarter[];
  /** Fog here is blown dust or sand. */
  dust?: boolean;
  /** Share of passes that are loose all the way, and in places. */
  gravel: number;
  mixed: number;
  /** How often each turns up, per km. */
  potholes: number;
  animals: number;
  sand: number;
  /** What wanders onto the road. */
  animal: AnimalKind;
  /** How many passes run along the sea, and what those are called. */
  coast: { share: number; pass: (word: string) => string; words: string[] };
  signs: { warning: 'diamond' | 'triangle'; /** Board and arrow. */ chevron: [string, string]; centre: { color: number; style: 'solid' | 'dashed' | 'double' }; edge: number; shield: string };
  /** One line for the menu. */
  blurb: string;
  regions: string[];
  /** Pass names, and how to say one in full. */
  pass: (word: string) => string;
  words: string[];
  people: string[];
  pros: [string, string, string, string, string];
}
export type AnimalKind = 'deer' | 'sheep' | 'goat' | 'boar' | 'moose' | 'cow' | 'capybara' | 'guanaco' | 'camel' | 'antelope';

const YELLOW: [string, string] = ['#f5b700', '#16181a'], WHITE = 0xe9ebe6, GOLD = 0xf0b020;
const list = (s: string) => s.split(',').map((x) => x.trim());

export const COUNTRIES: Record<CountryId, Country> = {
  japan: {
    id: 'japan', name: 'Japan', continent: 'Asia', keep: 'left', biome: 'japan', ...CLIMATES.temperate, gravel: 0, mixed: 0, potholes: 0.1, animals: 0.15, sand: 0, animal: 'deer',
    coast: { share: 0.12, pass: (w) => w, words: list('Nagisaki,Isohama,Shiomine,Kamome Cape,Umikaze,Tomonoura Bend,Aosaki') },
    signs: { warning: 'diamond', chevron: YELLOW, centre: { color: 0xf0a020, style: 'solid' }, edge: WHITE, shield: '#1c4fa1' },
    blurb: 'Where touge comes from. Four true seasons, smooth tarmac, hairpins without end.',
    regions: list('Kurokawa Hills,Amagiri Coast,Hakurei Range,Tenjin Highlands,Ryuzan Massif,Okuyama,Seto Ridge,Kaminari Plateau'),
    pass: (w) => w, words: [],
    people: list('Aoi,Daichi,Emi,Fumio,Genta,Hana,Isamu,Jun,Kaede,Kenta,Mako,Masa,Nao,Noriko,Osamu,Ren,Riku,Rin,Saki,Shun,Sora,Taichi,Takumi-chan,Tetsu,Umeko,Wataru,Yoko,Yuji,Yuna,Zenji,Big Hiro,Little Hiro,Dentist Mori,Tofu Kid,Auntie Sato,Professor,The Postman,Number Nine,Ghost,Lucky,Nurse Ito,Gravel,Two-Tone,Sensei Abe,Radio,The Twins,Noodle,Fuse,Badger,Midori'),
    pros: ['Reiko of the Bridge', 'Captain Hoshino', 'The Swallow', 'Dr Kurosawa', 'Old Man Goto'],
  },
  england: {
    id: 'england', name: 'England', continent: 'Europe', keep: 'left', mph: true, biome: 'moor', ...CLIMATES.oceanic, gravel: 0, mixed: 0.05, potholes: 0.75, animals: 0.6, sand: 0, animal: 'sheep',
    coast: { share: 0.16, pass: (w) => w, words: list('Gull Head Road,Smugglers’ Cove,Staithby Cliffs,Breakwater Bank,Saltwick Bay,Lantern Head,Seven Stacks') },
    signs: { warning: 'triangle', chevron: ['#16181a', '#f4f4ee'], centre: { color: WHITE, style: 'dashed' }, edge: WHITE, shield: '#0b5d3b' },
    blurb: 'Wet moors, fog, sheep, and more potholes than road.',
    regions: list('Harrowdale,The Blackfells,Wetherby Moors,Cold Ashdale,High Scarrow,Millstone Edge,Tarn Country,Greywold'),
    pass: (w) => `${w} Pass`, words: list('Crowthwaite,Hardbeck,Ravenscar,Thornhow,Wrayfell,Snakeholme,Kirkmoss,Blea Rigg,Winterfold,Hollin Bank,Stagstone,Harter Gill,Wolfcrag,Mossdale'),
    people: list('Alfie,Beth,Callum,Daisy,Ewan,Freya,George,Hattie,Imran,Jess,Kit,Lottie,Morgan,Nige,Olive,Priya,Reg,Sid,Tilly,Una,Vic,Wilf,Yasmin,Big Dave,Little Dave,Nan Potts,The Vicar,Gaffer,Tea Lady,Milkman'),
    pros: ['Maggie Thorne', 'Major Pike', 'The Kestrel', 'Dr Ashworth', 'Old Tom Fell'],
  },
  france: {
    id: 'france', name: 'France', continent: 'Europe', keep: 'right', biome: 'mediterranean', ...CLIMATES.mediterranean, gravel: 0, mixed: 0.05, potholes: 0.15, animals: 0.3, sand: 0, animal: 'goat',
    coast: { share: 0.4, pass: (w) => `Corniche ${w}`, words: list('de Girolu,de Portivecce,des Calanches,de Capu Rossu,du Maquis,de Santa Lucia,de Punta Bianca,des Embruns') },
    signs: { warning: 'triangle', chevron: ['#1b3f94', '#f4f4ee'], centre: { color: WHITE, style: 'dashed' }, edge: WHITE, shield: '#b3282d' },
    blurb: 'Dry summers, lavender hills and cyclists who know every corner better than you.',
    regions: list('Haute Garrigue,Pays de Lauze,Massif des Aigles,Vallée du Merle,Grand Balcon,Les Causses Noires,Côte Rousse,Plateau des Vents'),
    pass: (w) => `Col ${/^[AEIOUÉ]/.test(w) ? 'd’' : 'de '}${w}`, words: list('Merlaube,Valsorne,Ribaute,Escargasse,Malpertuis,Montclair,Sainte-Aube,Brisevent,Rochemaure,Cabrefol,Tournemire,Ombreval,Aiglemont,Peyrelade'),
    people: list('Amélie,Bastien,Chloé,Damien,Élodie,Farid,Gaspard,Hugo,Inès,Julien,Karim,Léa,Manon,Noé,Odile,Pascal,Quentin,Romane,Sylvie,Théo,Valérie,Yanis,Zoé,Gros Louis,Petit Louis,Le Boulanger,Tante Odette,Le Facteur,La Prof'),
    pros: ['Colette Marchand', 'Capitaine Roux', 'L’Hirondelle', 'Docteur Vasseur', 'Le Vieux Gaston'],
  },
  germany: {
    id: 'germany', name: 'Germany', continent: 'Europe', keep: 'right', biome: 'alps', ...CLIMATES.alpine, gravel: 0, mixed: 0, potholes: 0.08, animals: 0.35, sand: 0, animal: 'boar',
    coast: { share: 0, pass: (w) => w, words: list('') },
    signs: { warning: 'triangle', chevron: ['#c8202c', '#f4f4ee'], centre: { color: WHITE, style: 'dashed' }, edge: WHITE, shield: '#e8b400' },
    blurb: 'Dark forest, perfect tarmac, and real winters.',
    regions: list('Dunkelwald,Oberes Falkental,Die Hohe Rauh,Silberkamm,Wolfsgebirge,Tannengrund,Steinalb,Nebeltal'),
    pass: (w) => `${w}pass`, words: list('Falken,Raben,Silber,Wolfs,Eis,Tannen,Hirsch,Nebel,Kreuz,Adler,Hexen,Mühl,Stein,Sonnen'),
    people: list('Anke,Benno,Carla,Dieter,Elif,Fritz,Greta,Heiko,Ines,Jonas,Klara,Lukas,Mehmet,Nele,Otto,Petra,Rolf,Silke,Timo,Uschi,Volker,Wiebke,Yusuf,Der Lange,Der Kurze,Die Försterin,Meister Kurt,Oma Hilde,Der Bäcker'),
    pros: ['Heike Brandt', 'Hauptmann Vogel', 'Die Schwalbe', 'Doktor Eisner', 'Der Alte Krause'],
  },
  italy: {
    id: 'italy', name: 'Italy', continent: 'Europe', keep: 'right', biome: 'mediterranean', ...CLIMATES.mediterranean, gravel: 0, mixed: 0.18, potholes: 0.45, animals: 0.3, sand: 0, animal: 'boar',
    coast: { share: 0.42, pass: (w) => `Costiera ${w}`, words: list('dei Limoni,di San Telmo,delle Sirene,di Porto Vecio,del Faro,di Capo Rosso,delle Agavi,dei Pescatori') },
    signs: { warning: 'triangle', chevron: ['#16181a', '#f4f4ee'], centre: { color: WHITE, style: 'dashed' }, edge: WHITE, shield: '#1b3f94' },
    blurb: 'Cypress hills, hot summers, and the odd stretch of white gravel.',
    regions: list('Colli del Falco,Costa dei Pini,Alta Valbruna,Monti Serrani,Le Dolomie,Terre Bianche,Riviera Alta,Altopiano del Vento'),
    pass: (w) => `Passo ${w}`, words: list('della Volpe,dei Corvi,del Falco,Valbruna,Serralta,delle Capre,San Ruvo,Montescuro,Pietranera,dell’Eco,del Lupo,Acquafredda,Belvento,Castelrosso'),
    people: list('Alessia,Bruno,Carla,Dario,Elena,Fabio,Giulia,Ivo,Lorenzo,Marta,Nico,Ornella,Paolo,Rita,Sandro,Teresa,Ugo,Vera,Walter,Zeno,Nonna Pina,Il Dottore,Il Fornaio,Zio Beppe,La Rossa,Il Biondo,Il Postino,Gigi,Samir'),
    pros: ['Bianca del Ponte', 'Capitano Riva', 'La Rondine', 'Dottor Ferri', 'Vecchio Tonino'],
  },
  canada: {
    id: 'canada', name: 'Canada', continent: 'North America', keep: 'right', biome: 'boreal', ...CLIMATES.boreal, gravel: 0.34, mixed: 0.3, potholes: 0.45, animals: 0.6, sand: 0, animal: 'moose',
    coast: { share: 0.14, pass: (w) => w, words: list('Tidewater Road,Orca Point,Driftwood Bay,Fogbound Head,Lighthouse Spur,Kelp Cove,Storm Strand') },
    signs: { warning: 'diamond', chevron: YELLOW, centre: { color: GOLD, style: 'double' }, edge: WHITE, shield: '#1f7a45' },
    blurb: 'Logging roads, deep winters and moose. Expect to need gravel tyres.',
    regions: list('Cedar Inlet,Lost Moose Valley,The Tamarack Range,Caribou Divide,Mount Sorrow,Raven Coast,Birchbark Hills,Northern Spur'),
    pass: (w) => w, words: list('Cutblock 40,Grizzly Mainline,Salmon Arm Spur,Widowmaker Hill,Old Mill Road,Beaver Creek,Timberline,Ghost Lake Road,Cariboo Spur,Kettle Summit,Frostbite Hill,Driftwood Main,Loon Lake,Boomstick Road'),
    people: list('Annie,Beau,Chantal,Doug,Etienne,Fern,Gord,Harpreet,Iris,Jean-Guy,Kelsey,Liam,Mackenzie,Noah,Ollie,Pavel,Quinn,Rosalie,Sean,Tanya,Wes,Winnie,Zack,Big Red,Little Red,Trucker Joe,The Ranger,Doc Lavoie,Skidder,Moose'),
    pros: ['Josie Lachance', 'Captain Fraser', 'The Nighthawk', 'Dr Tremblay', 'Old Man Mackinnon'],
  },
  usa: {
    id: 'usa', name: 'United States', continent: 'North America', keep: 'right', mph: true, biome: 'canyon', ...CLIMATES.canyon, gravel: 0.08, mixed: 0.16, potholes: 0.35, animals: 0.35, sand: 0.3, animal: 'deer',
    coast: { share: 0.16, pass: (w) => w, words: list('Pelican Highway,Big Fog Point,Sea Lion Grade,Redwood Shore,Breaker Road,Lost Surfer Bend,Pacific Shelf') },
    signs: { warning: 'diamond', chevron: YELLOW, centre: { color: GOLD, style: 'double' }, edge: WHITE, shield: '#2b2f33' },
    blurb: 'Red rock canyons, long sight lines and cold clear winters.',
    regions: list('Rattler Canyon,Mesa Verdad,The Painted Range,Coyote Rim,Thunder Butte,Dry Fork,Silver Gulch,Devil’s Shelf'),
    pass: (w) => w, words: list('Dead Horse Grade,Snake River Road,Copper Canyon,Lookout Point,Mule Ridge,Whiskey Pass,Buzzard Grade,Lariat Loop,Tombstone Hill,Juniper Summit,Redwall Road,Prospector Pass,Cinder Hill,Last Chance Grade'),
    people: list('Ace,Bonnie,Carlos,Dakota,Eddie,Faith,Gus,Hector,Ivy,Jamal,Kayla,Luis,Maya,Nate,Opal,Pete,Rosa,Shawn,Tasha,Uma,Vince,Wyatt,Zoe,Big Earl,Little Earl,Sheriff,Diner Dot,Mailman,Coach'),
    pros: ['Ruby Tanner', 'Captain Cole', 'The Roadrunner', 'Doc Whitaker', 'Old Man Hollis'],
  },
  mexico: {
    id: 'mexico', name: 'Mexico', continent: 'North America', keep: 'right', biome: 'cactus', ...CLIMATES.sierra, gravel: 0.1, mixed: 0.24, potholes: 0.75, animals: 0.45, sand: 0.35, animal: 'cow',
    coast: { share: 0.18, pass: (w) => `Costera ${w}`, words: list('del Pelícano,de las Palmas,Bahía Honda,de la Marea,del Faro,Punta Brava,de los Cangrejos') },
    signs: { warning: 'diamond', chevron: YELLOW, centre: { color: GOLD, style: 'solid' }, edge: WHITE, shield: '#2b2f33' },
    blurb: 'Cactus sierra. Dry for months, then the rains come all at once.',
    regions: list('Sierra del Coyote,Valle Quemado,Altos de la Luna,Barranca Honda,Espinazo Mayor,Costa Brava Sur,Mesa del Águila,Sierra Callada'),
    pass: (w) => `Paso ${w}`, words: list('del Coyote,de la Luna,Quemado,del Águila,de las Ánimas,El Mirador,de los Nopales,Piedra Rota,del Cuervo,La Culebra,de San Telmo,Tierra Roja,del Gavilán,Siete Curvas'),
    people: list('Adriana,Beto,Chava,Diana,Esteban,Fernanda,Gael,Hilda,Itzel,Joaquín,Karla,Lalo,Memo,Nayeli,Omar,Paco,Quique,Rocío,Santi,Toña,Ulises,Vero,Ximena,El Güero,La Maestra,Doña Lupe,El Taquero,El Cartero,Chuy'),
    pros: ['Lucía del Puente', 'Capitán Ríos', 'La Golondrina', 'Doctor Salvatierra', 'Don Chema'],
  },
  brazil: {
    id: 'brazil', name: 'Brazil', continent: 'South America', keep: 'right', biome: 'tropical', ...CLIMATES.tropical, gravel: 0.16, mixed: 0.26, potholes: 0.7, animals: 0.35, sand: 0, animal: 'capybara',
    coast: { share: 0.24, pass: (w) => `Beira-Mar ${w}`, words: list('da Garoupa,do Farol,das Ondas,da Pedra Alta,do Pescador,da Restinga,da Maresia') },
    signs: { warning: 'diamond', chevron: YELLOW, centre: { color: GOLD, style: 'double' }, edge: WHITE, shield: '#2b2f33' },
    blurb: 'Rainforest escarpments, red dirt, and downpours most afternoons.',
    regions: list('Serra Verde,Vale do Tucano,Chapada Alta,Serra das Brumas,Paredão,Costa da Mata,Morro Vermelho,Planalto Velho'),
    pass: (w) => `Serra ${w}`, words: list('do Tucano,da Onça,das Brumas,do Macaco,da Graça Velha,dos Ventos,do Jacu,da Neblina,Vermelha,do Facão,da Lua,do Rastro Fundo,das Antas,do Mirante'),
    people: list('Ana,Beto,Caio,Duda,Edson,Fábio,Gabi,Heitor,Iara,João,Kátia,Léo,Mateus,Nina,Otávio,Paula,Rafa,Sônia,Tião,Vitor,Wanda,Yuri,Zeca,Dona Cida,Seu Jorge,Padeiro,Professora,Grandão,Baixinho'),
    pros: ['Marina da Ponte', 'Capitão Moura', 'A Andorinha', 'Doutor Teles', 'Velho Bento'],
  },
  argentina: {
    id: 'argentina', name: 'Argentina', continent: 'South America', keep: 'right', biome: 'andes', ...CLIMATES.andean, gravel: 0.3, mixed: 0.24, potholes: 0.45, animals: 0.45, sand: 0.1, animal: 'guanaco',
    coast: { share: 0.08, pass: (w) => `Costanera ${w}`, words: list('del Pingüino,del Faro Sur,de las Ballenas,Punta Fría,del Temporal,de los Lobos,Bahía Gris') },
    signs: { warning: 'diamond', chevron: YELLOW, centre: { color: GOLD, style: 'solid' }, edge: WHITE, shield: '#2b2f33' },
    blurb: 'High Andes. Wind, dust, long gravel climbs and snow on the tops.',
    regions: list('Valle del Cóndor,Quebrada Roja,Alta Pampa,Cordón Nevado,Los Gigantes,Lago Hondo,Sierra del Puma,Fin del Camino'),
    pass: (w) => `Cuesta ${w}`, words: list('del Cóndor,de la Zorra,del Viento,Colorada,del Puma,de los Guanacos,Portezuela,del Diablo Manso,Blanca,de Lipeo,del Gaucho,Piedra Parada,del Silencio,Hermosa'),
    people: list('Abril,Bautista,Camila,Diego,Emilia,Facundo,Guada,Hernán,Ignacio,Julieta,Kevin,Lautaro,Malena,Nahuel,Oriana,Pablo,Rocío,Santino,Tomás,Uma,Valentín,Yamila,El Flaco,El Gordo,La Colo,Tía Marta,El Panadero,El Cartero,Doña Elsa'),
    pros: ['Mercedes Puente', 'Capitán Aguirre', 'La Golondrina', 'Doctor Sosa', 'El Viejo Ramón'],
  },
  egypt: {
    id: 'egypt', name: 'Egypt', continent: 'Africa', keep: 'right', biome: 'desert', ...CLIMATES.desert, dust: true, gravel: 0.1, mixed: 0.22, potholes: 0.5, animals: 0.4, sand: 1, animal: 'camel',
    coast: { share: 0.18, pass: (w) => `Ras ${w}`, words: list('Morgan,Zaytun,Lulu,Sadaf,Nawras,Fanar,Azraq') },
    signs: { warning: 'triangle', chevron: ['#c8202c', '#f4f4ee'], centre: { color: WHITE, style: 'dashed' }, edge: WHITE, shield: '#1b3f94' },
    blurb: 'Desert mountains. No winter, no rain, sand across the road and dust in the valleys.',
    regions: list('Red Hills,Wadi Qamar,Gebel Nasr,Eastern Scarp,Gebel Shams,Granite Coast,Wadi Rih,The High Desert'),
    pass: (w) => `Wadi ${w}`, words: list('Qamar,Nasr,Rih,Ghazal,Hagar,Shams,Dib,Nakhl,Zarqa,Saqr,Ramla,Nur,Aqrab,Safa'),
    people: list('Amira,Bassem,Dalia,Emad,Farida,Galal,Hany,Iman,Karim,Laila,Mostafa,Nadia,Omar,Rania,Sameh,Tarek,Wael,Yasmine,Ziad,Mina,Salma,Hossam,The Dentist,Ustaz Adel,Tante Soad,The Baker,Number Seven,Tall Ali,Short Ali'),
    pros: ['Nour of the Bridge', 'Captain Shaker', 'The Falcon', 'Dr Mansour', 'Uncle Fathy'],
  },
  southafrica: {
    id: 'southafrica', name: 'South Africa', continent: 'Africa', keep: 'left', biome: 'savanna', ...CLIMATES.savanna, gravel: 0.18, mixed: 0.26, potholes: 0.6, animals: 0.55, sand: 0.1, animal: 'antelope',
    coast: { share: 0.28, pass: (w) => `${w} Drive`, words: list('Whale Bay,Kelpkop,Twelve Buttress,Seal Point,Stormstrand,Perlemoen,Gannet Rock') },
    signs: { warning: 'triangle', chevron: ['#c8202c', '#f4f4ee'], centre: { color: WHITE, style: 'dashed' }, edge: GOLD, shield: '#0b5d3b' },
    blurb: 'Golden grass, gravel kloofs and summer thunderstorms. Antelope have right of way.',
    regions: list('Aloe Valley,Bobbejaan Hills,The Blouberge,Storm Kloof,Drakenkop,Karoo Edge,Thorn Country,Rooikrans'),
    pass: (w) => `${w} Pass`, words: list('Bobbejaan,Rooiberg,Aloe,Stormkloof,Kudu,Blouhoek,Thornveld,Eland,Witklip,Swartnek,Protea,Jakkals,Windnek,Grysbok'),
    people: list('Anele,Bongani,Carien,Dirk,Elna,Fikile,Gerhard,Hope,Imraan,Johan,Khanyi,Lindiwe,Musa,Naledi,Pieter,Refilwe,Sipho,Thandi,Uviwe,Vusi,Willem,Yusuf,Zanele,Oom Piet,Tannie Bets,The Baker,Teacher Dlamini,Shorty,Biltong'),
    pros: ['Thembi Nkosi', 'Captain van Wyk', 'The Fish Eagle', 'Dr Naidoo', 'Oupa Jan'],
  },
  saudi: {
    id: 'saudi', name: 'Saudi Arabia', continent: 'Asia', keep: 'right', biome: 'desert', ...CLIMATES.desert, dust: true, gravel: 0.06, mixed: 0.18, potholes: 0.12, animals: 0.5, sand: 1.2, animal: 'camel',
    coast: { share: 0.1, pass: (w) => `Corniche ${w}`, words: list('Al Lulu,Al Murjan,Al Fanar,Al Sadaf,Al Marsa,Al Nawras,Al Khalij') },
    signs: { warning: 'triangle', chevron: YELLOW, centre: { color: GOLD, style: 'solid' }, edge: WHITE, shield: '#0b5d3b' },
    blurb: 'Smooth new roads down enormous cliffs. Heat, drifting sand, camels.',
    regions: list('Jabal Sahab,Wadi Hamra,The Escarpment,Harrat Sawda,Jabal Nimr,Rimal Coast,Najd Heights,Wadi Rimal'),
    pass: (w) => `Aqabat ${w}`, words: list('Hamra,Sahab,Nimr,Rimal,Sawda,Sidr,Ghurab,Barq,Safra,Thalab,Najm,Hisn,Reem,Sakhra'),
    people: list('Abdullah,Badr,Dana,Faisal,Ghada,Hamad,Huda,Jawaher,Khalid,Lama,Majed,Nawaf,Nouf,Rakan,Reem,Saad,Sultan,Turki,Wafa,Yazeed,Abu Fahd,Umm Saad,The Engineer,Coffee Man,Number Five,The Pilot,Desert Fox,Professor Hind'),
    pros: ['Sara of the Bridge', 'Captain Nasser', 'The Falcon', 'Dr Alharthi', 'Abu Salem'],
  },
  iran: {
    id: 'iran', name: 'Iran', continent: 'Asia', keep: 'right', biome: 'arid', ...CLIMATES.arid, dust: true, gravel: 0.1, mixed: 0.22, potholes: 0.4, animals: 0.5, sand: 0.35, animal: 'goat',
    coast: { share: 0.08, pass: (w) => `Jaddeh-ye ${w}`, words: list('Darya,Morvarid,Sahel,Fanus,Mahi,Sadaf,Moj') },
    signs: { warning: 'triangle', chevron: YELLOW, centre: { color: WHITE, style: 'solid' }, edge: WHITE, shield: '#0b5d3b' },
    blurb: 'High bare mountains: dusty and hot in summer, snowed in by winter.',
    regions: list('Kuh-e Sorkh,Dasht-e Bad,Alborz-e Kuchak,Sang-e Siah,Simorgh Range,Darya Foothills,Kaviran,Sepid Valley'),
    pass: (w) => `Gardaneh-ye ${w}`, words: list('Sorkh,Simorgh,Barf,Sang,Gorg,Aftab,Shahin,Zagh,Mahtab,Palang,Chenar,Seda,Anar,Tufan'),
    people: list('Arash,Bahar,Cyrus,Dariush,Elham,Farhad,Golnaz,Hamid,Iraj,Jaleh,Kaveh,Leila,Mina,Navid,Omid,Parisa,Ramin,Shirin,Tara,Vahid,Yasaman,Zahra,Agha Reza,The Baker,Teacher Nasrin,Doctor Behzad,Tall Mehdi,Amu Karim,Saffron'),
    pros: ['Roya of the Bridge', 'Captain Rostami', 'The Swallow', 'Dr Kamali', 'Baba Naser'],
  },
  india: {
    id: 'india', name: 'India', continent: 'Asia', keep: 'left', biome: 'ghats', ...CLIMATES.monsoon, gravel: 0.12, mixed: 0.3, potholes: 1, animals: 0.7, sand: 0, animal: 'cow',
    coast: { share: 0.16, pass: (w) => `${w} Coast Road`, words: list('Sagar,Moti,Nariyal,Machhli,Lighthouse,Shankh,Lehar') },
    signs: { warning: 'triangle', chevron: YELLOW, centre: { color: WHITE, style: 'dashed' }, edge: WHITE, shield: '#2b2f33' },
    blurb: 'Tea-green ghats, the monsoon, potholes, and cows with nowhere to be.',
    regions: list('Neelgarh Hills,Chandan Valley,The Western Steps,Megh Range,Himgiri Heights,Sagar Ghats,Mayur Hills,Kesar Ridge'),
    pass: (w) => `${w} Ghat`, words: list('Mayur,Chandan,Megh,Neel,Kesar,Hathi,Surya,Bagh,Indradhan,Lal Patthar,Garud,Chai Bagan,Naag,Pavan'),
    people: list('Aditi,Bala,Chitra,Dev,Esha,Farhan,Gauri,Harsh,Isha,Jaya,Kabir,Lakshmi,Manoj,Neha,Ojas,Pooja,Rahul,Sana,Tejas,Uday,Vikram,Yash,Zoya,Auntie Rao,Uncle Joseph,Chai Wallah,Professor Iyer,Postmaster,Colonel Sahib'),
    pros: ['Meera of the Bridge', 'Captain Rathore', 'The Kingfisher', 'Dr Banerjee', 'Dada Shinde'],
  },
};
export const countryOf = (id: CountryId | undefined): Country => COUNTRIES[id ?? 'japan'];

/** What people call the road surface. */
export const ROAD_NAME: Record<RoadKind, string> = { tarmac: 'Tarmac', mixed: 'Part gravel', gravel: 'Gravel' };
export const ANIMAL_NAME: Record<AnimalKind, string> = {
  deer: 'Deer', sheep: 'Sheep', goat: 'Goats', boar: 'Wild boar', moose: 'Moose', cow: 'Cattle', capybara: 'Capybaras', guanaco: 'Guanacos', camel: 'Camels', antelope: 'Antelope',
};

/** Speeds as the locals read them. */
export const speedIn = (c: Country, ms: number) => ms * (c.mph ? 2.23694 : 3.6);
export const speedUnit = (c: Country) => (c.mph ? 'mph' : 'km/h');
export const speedText = (c: Country, ms: number) => `${Math.round(speedIn(c, ms))} ${speedUnit(c)}`;
