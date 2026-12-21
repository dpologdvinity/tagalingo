export const RETELLING_CHAR_LIMIT = 500;

/** An original conversation for listening and retelling practice. */
export const MARKET_LISTENING = {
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
