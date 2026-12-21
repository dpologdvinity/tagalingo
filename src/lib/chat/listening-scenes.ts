export const RETELLING_CHAR_LIMIT = 500;

const market = {
  heading: "Listen at the market",
  title: "Sa tindahan ng prutas",
  lines: [
    ["A", "Magandang umaga po. May hinog po ba kayong mangga?", "Good morning. Do you have any ripe mangoes?"],
    [
      "B",
      "Ubos na po ang mangga ngayong umaga. May saging at pinya po.",
      "We’re out of mangoes this morning. We have bananas and pineapples.",
    ],
    ["A", "Alin po ang mas mura? Pangmeryenda lang po sana.", "Which costs less? I just want something for a snack."],
    [
      "B",
      "Mas mura po ang saging. Limang piso po ang isa. Apatnapung piso naman po ang isang pinya.",
      "The bananas are cheaper. They’re five pesos each. A pineapple is forty pesos.",
    ],
    ["A", "Matamis po ba ang saging?", "Are the bananas sweet?"],
    ["B", "Opo, hinog na po ang mga ito. Ilan po ang gusto ninyo?", "Yes, they’re ripe. How many would you like?"],
    ["A", "Anim po. Babalik na lang ako mamaya para sa pinya.", "Six, please. I’ll come back for the pineapple later."],
    ["B", "Sige po. Tatlumpung piso po lahat.", "All right. That’s thirty pesos altogether."],
    ["A", "Heto po ang limampung piso.", "Here’s fifty pesos."],
    ["B", "Salamat po. Heto po ang dalawampung pisong sukli ninyo.", "Thank you. Here’s your twenty pesos in change."],
  ],
  prompts: [
    "What was sold out?",
    "What did the customer buy, and how many?",
    "How much change did the vendor give back?",
  ],
} as const;

const busStop = {
  heading: "Listen at the bus stop",
  title: "Sa hintuan ng bus",
  lines: [
    [
      "A",
      "Magandang hapon po. Dadaan po ba rito ang bus papuntang munisipyo?",
      "Good afternoon. Does the bus to the town hall stop here?",
    ],
    [
      "B",
      "Hindi po. Sa kabilang hintuan po dumadaan ang bus papuntang munisipyo.",
      "No. The bus to the town hall stops on the other side.",
    ],
    ["A", "Malayo po ba ang kabilang hintuan?", "Is the other stop far?"],
    [
      "B",
      "Malapit lang po. Tumawid po kayo sa tawiran. Nasa tapat ng botika ang hintuan.",
      "It’s close. Use the crosswalk. The stop is across from the pharmacy.",
    ],
    ["A", "Anong oras po ang susunod na bus?", "What time is the next bus?"],
    ["B", "Ala-una y medya po. May sampung minuto pa.", "At one thirty. There are still ten minutes."],
    ["A", "Magkano po ang pamasahe papuntang munisipyo?", "How much is the fare to the town hall?"],
    ["B", "Dalawampung piso po.", "Twenty pesos."],
    ["A", "Salamat po. Doon na po ako maghihintay.", "Thanks. I’ll wait over there."],
    ["B", "Walang anuman po. Ingat sa pagtawid.", "You’re welcome. Be careful crossing."],
  ],
  prompts: ["Where should the passenger wait?", "What time is the next bus?", "How much is the fare to the town hall?"],
} as const;

export const LISTENING_SCENES = {
  "market-listening": market,
  "bus-stop-listening": busStop,
} as const;

export type ListeningScene = keyof typeof LISTENING_SCENES;

export function isListeningScene(value: unknown): value is ListeningScene {
  return typeof value === "string" && Object.hasOwn(LISTENING_SCENES, value);
}
