/**
 * TEMPORARY: the word list round 40 plays with.
 *
 * Round 40 was live when the round-41 cleanup landed. Its answer, bonus
 * words and burn words were committed onchain from this list, so it keeps
 * the list to its end: no word in it stops being guessable mid-round, and
 * none of the 304 additions becomes guessable in it.
 *
 * Built as WORDS minus the additions plus the removals, rather than as a
 * second 4,584-word copy. word-lists.test.ts pins its sha256 to main's WORDS
 * from before the cleanup, so a slip in any of these lists fails the tests.
 *
 * Delete this file, WORD_LIST_CHANGE_ROUND and their call sites once round
 * 41 is underway, as #331 did for round 36.
 */

import { WORDS, ROUND_41_ADDITIONS } from './guess_words_clean';

/** Added to SLANG_ALLOWLIST in the round-41 cleanup. */
export const ROUND_41_SLANG_ADDITIONS: readonly string[] = [
  "ANONS", "DAPPS", "HODLS", "LAMBO", "MEMED", "MFERS", "PEPES", "SPAMS",
  "STONK", "VIBED", "WOJAK",
];

/** Removed in the round-41 cleanup and added to BANNED_GUESSES. */
export const ROUND_41_BANNED: readonly string[] = [
  "ARIAN", "ARSED", "ASSED", "ASSES", "BANTU", "BIMBO", "BOERS", "BONER",
  "BONGS", "BOOBS", "BRICS", "BUSTY", "CHING", "COKED", "DICKS", "DICKY",
  "DIKES", "DILDO", "ENEMA", "FANNY", "FATWA", "FECAL", "FECES", "GANJA",
  "GITMO", "GROPE", "GULAG", "GYPSY", "HORNY", "HYMEN", "LABIA", "LEPER",
  "METOO", "MOORS", "NAPPY", "NUDES", "PANSY", "PANTY", "PENIS", "PIMPS",
  "PINOY", "PISSY", "POOPS", "POOPY", "PUBES", "PUBIC", "PUKED", "RAQQA",
  "RICAN", "SEMEN", "SHAGS", "SLAGS", "SNOTS", "SPANK", "SPERM", "TAJIK",
  "TALIB", "TATAR", "THAIS", "THONG", "TURDS", "TUTSI", "URINE", "UTERO",
  "VULVA", "WENCH",
];

/**
 * Removed in the round-41 cleanup and NOT banned: none is offensive, they
 * are fragments, foreign words, names, brands, or obscure terms.
 */
export const ROUND_41_REMOVED: readonly string[] = [
  "AIRES", "ALGAL", "ALTHO", "ALWAY", "AMIGA", "AMINE", "ANJOU", "ANOVA",
  "ANSAR", "ANTED", "ARDEN", "ARRAS", "ASKIN", "ASSOC", "ATMOS", "AWAYS",
  "AXLED", "BAHIA", "BAMBA", "BANCO", "BANDA", "BARCA", "BEGUM", "BERKS",
  "BETIS", "BIGHT", "BODED", "BOSCH", "BRANT", "BREST", "BRONY", "BUENA",
  "BULKS", "BURQA", "BURSA", "BUSHS", "BYERS", "CALFS", "CALIF", "CAMRY",
  "CAPRA", "CARDI", "CARNE", "CARTA", "CAUSA", "CHANG", "CHENG", "CHINE",
  "CHOCO", "CLARY", "COEUR", "COHEN", "COMIN", "COMME", "COMTE", "CONED",
  "CONST", "COORS", "CORSA", "CORSO", "COURS", "COYED", "CRUMP", "CRYIN",
  "DAMPS", "DEEPS", "DEVEL", "DIMED", "DIMER", "DIRTS", "DOESN", "DRAKE",
  "DROIT", "DUDED", "DUKED", "DUMBS", "DUSKS", "EATIN", "ECHOS", "ELSES",
  "ENTRE", "ESQUE", "ETHNO", "FACIE", "FAIRE", "FAMES", "FIDES", "FIFED",
  "FLEWS", "FLYIN", "FONDS", "FOOTE", "FOOTS", "FORMA", "FORZA", "FUNKS",
  "FUZED", "GARDE", "GAUSS", "GENTE", "GIBED", "GIVIN", "GLADS", "GLOBO",
  "GLOCK", "GOLFS", "GRIMS", "GUYED", "GYBED", "HALED", "HALFS", "HARDS",
  "HARED", "HAVIN", "HAWED", "HECKS", "HEROS", "HIGHT", "HIVED", "HOAXS",
  "HOMME", "IGNIS", "ILLUS", "INCHS", "INFOS", "INTHE", "ISLED", "IVIED",
  "JAVAS", "JEEPS", "JOSHS", "JURIS", "KNOPF", "KRAZY", "LADED", "LAMED",
  "LASED", "LAZED", "LEFTS", "LIBRE", "LIFES", "LISSA", "LIVIN", "LOCUM",
  "LONES", "LOUDS", "LOVIN", "LUCHA", "LUCKS", "LYRED", "MAHAL", "MAKIN",
  "MANUS", "MARDI", "MASSE", "MAWED", "MAZED", "MEARS", "MICAS", "MIKED",
  "MILDS", "MONDE", "MORNS", "MOVIN", "MUFTI", "MUNDO", "MURKS", "MUSKS",
  "MUSTS", "NEATH", "NEATS", "NEXTS", "NICES", "NICHT", "NODED", "NOIRE",
  "NOONE", "NOONS", "NOTRE", "OARED", "OFTHE", "ONLYS", "OREAL", "PARMA",
  "PARTE", "PARTI", "PEAKE", "PIKED", "PINUS", "PITHS", "PLANO", "PLATA",
  "POCKS", "POCKY", "POMPS", "POPED", "PORKS", "PORTA", "PORTE", "POXED",
  "PRIMS", "PRIUS", "PROST", "PRYED", "PUGET", "PUNTA", "PURDY", "PURES",
  "PUSHA", "QUINN", "RAHIM", "RAINA", "RAINE", "RAJYA", "RAMOS", "RANCE",
  "RANDI", "RASED", "RAVEL", "RAZAK", "READE", "REALS", "REALY", "RECEP",
  "REDDY", "REDOX", "REIMS", "REISS", "RELYS", "REMUS", "RESTO", "REVIS",
  "RHODA", "RHONE", "RICED", "RICES", "RICKI", "RICOH", "RIDIN", "RIGGS",
  "RIKKI", "RIPON", "RIVAS", "RIZAL", "ROCCA", "ROCHA", "RODIN", "ROGEN",
  "ROLFE", "ROLLO", "ROQUE", "ROSED", "ROXAS", "RUDES", "RUGER", "SABRA",
  "SACCO", "SACHS", "SACRA", "SAGAR", "SAHEB", "SAHEL", "SAITH", "SAJID",
  "SAKAI", "SAKHO", "SALAS", "SALMA", "SANAA", "SANDI", "SANGH", "SATYA",
  "SAUER", "SAULT", "SAVIN", "SAYED", "SAYIN", "SCAPE", "SEEIN", "SEEMA",
  "SELFS", "SELIG", "SELIM", "SENPI", "SEONG", "SEPTA", "SETHI", "SHALT",
  "SHANA", "SHARI", "SHERI", "SHING", "SHONA", "SHREE", "SHURA", "SICKS",
  "SIMMS", "SIMPY", "SITKA", "SIVAN", "SKODA", "SLAWS", "SLIGO", "SMAUG",
  "SMOTE", "SOBRE", "SOCAL", "SOFIE", "SOFTS", "SOLON", "SOOTS", "SOREN",
  "SOUSA", "SPAKE", "SPEER", "SPIRO", "SPITZ", "STADE", "STARZ", "STEEN",
  "STEYN", "STOLL", "STOTT", "STROM", "STURM", "STURT", "STYED", "SULLY",
  "SURRY", "SURYA", "SUSSY", "SUZIE", "SWAMY", "TACTS", "TAIJI", "TAKEI",
  "TAKIN", "TALLS", "TAMAN", "TAMIR", "TANTO", "TAREK", "TARIK", "TARTE",
  "TEAKS", "TEGAN", "TELCO", "TERRE", "TESTA", "TETON", "TEVEZ", "THIEL",
  "THORP", "THULE", "THURS", "TIAGO", "TIANA", "TIBER", "TIDED", "TIDYS",
  "TILDA", "TIMON", "TIMUR", "TINTO", "TOBEY", "TOFUS", "TOKIO", "TOMAR",
  "TONTO", "TOPPS", "TOWNE", "TRACI", "TRAPP", "TREED", "TROTT", "TRYIN",
  "TRYON", "TSANG", "TUBAL", "TUBBS", "TULSI", "TUTTI", "TYCHO", "TYROL",
  "UDALL", "UNDOS", "UNGER", "UNSER", "UNWIN", "UPHAM", "URALS", "URIAH",
  "URIBE", "URIEL", "USMAN", "UTLEY", "VALLI", "VANED", "VARDY", "VARNA",
  "VARUN", "VELLA", "VELMA", "VERMA", "VERNA", "VESTA", "VIDYA", "VIKAS",
  "VINED", "VINOD", "VIRAT", "VIVEK", "VIVRE", "VOLGA", "VRIES", "WAITE",
  "WALID", "WARNE", "WEILL", "WESTS", "WIFES", "WILKS", "WILLI", "WIRTH",
  "WISES", "WIVED", "WOOLS", "WYETH", "WYMAN", "XHAKA", "XIANG", "YAWED",
  "YEUNG", "YOGAS", "YONGE", "YUNUS", "ZAMAN", "ZEALS", "ZESTS", "ZHONG",
  "ZOOEY", "ZORRO", "ZYNGA",
];

const ROUND_41_ADDED = new Set<string>([...ROUND_41_ADDITIONS, ...ROUND_41_SLANG_ADDITIONS]);

/** Round 40's list: 4,584 words, sorted as WORDS is. */
export const WORDS_THROUGH_ROUND_40: string[] = [
  ...WORDS.filter(w => !ROUND_41_ADDED.has(w)),
  ...ROUND_41_BANNED,
  ...ROUND_41_REMOVED,
].sort();
