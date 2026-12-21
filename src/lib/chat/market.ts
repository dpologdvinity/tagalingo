import { normalizeAnswer } from "@/lib/normalize";
import type { ChatReply } from "./tutor";

const fruitPrices = {
  saging: { tagalog: "Limang piso po ang isang saging.", english: "Five pesos for one banana." },
  pinya: { tagalog: "Apatnapung piso po ang isang pinya.", english: "Forty pesos for one pineapple." },
};

type AvailableFruit = keyof typeof fruitPrices;
type MarketState =
  { stage: "request" | "substitute" | "done" } | { stage: "price" | "decision"; fruit: AvailableFruit };

export type MarketTurn = {
  state: MarketState;
  vendor: ChatReply;
  understood?: { intent: string; example: string };
};

export const MARKET_OPENING: MarketTurn = {
  state: { stage: "request" },
  vendor: {
    text: "Magandang umaga po! Ano po ang hanap ninyo?",
    translation: "Good morning! What are you looking for?",
    hint: "May mangga po ba kayo?",
  },
};

const soldOut: MarketTurn = {
  state: { stage: "substitute" },
  vendor: {
    text: "Ubos na po ang mangga. May saging at pinya po. Alin ang gusto ninyo?",
    translation: "We're out of mangoes. We have bananas and pineapples. Which would you like?",
    hint: "Saging na lang po.",
  },
};

const closing = {
  text: "Salamat po! Balik po kayo.",
  translation: "Thank you! Please come again.",
};

function quote(fruit: AvailableFruit): ChatReply {
  const price = fruitPrices[fruit];
  return {
    text: `${price.tagalog} Kukunin po ba ninyo?`,
    translation: `${price.english} Will you take it?`,
    hint: "Sige po, kukunin ko.",
  };
}

/** Recognize common market intents offline. Unclear replies keep the current task open. */
export function replyAtMarket(state: MarketState, input: string): MarketTurn {
  const text = normalizeAnswer(input);
  const asksPrice = /\b(magkano|presyo)\b/.test(text);
  if (state.stage === "done") return { state, vendor: closing };
  if (state.stage === "decision") {
    const declined =
      /\b(hindi na|ayoko|huwag|wag|sa susunod|hindi po muna|hindi ko kukunin)\b|^hindi( po)?( salamat)?$/.test(text);
    const accepted = /\b(sige|oo|kukunin ko|bibilhin ko|bibili ako|pabili)\b/.test(text);
    if (declined || accepted) {
      return {
        state: { stage: "done" },
        vendor: declined ? closing : { text: "Heto na po. Salamat!", translation: "Here you go. Thank you!" },
        understood: declined
          ? { intent: "You declined the offer.", example: "Hindi na lang po, salamat." }
          : { intent: "You agreed to buy the fruit.", example: "Sige po, kukunin ko." },
      };
    }
    if (asksPrice) return { state, vendor: quote(state.fruit) };
    return {
      state,
      vendor: {
        text: "Kukunin po ba ninyo?",
        translation: "Will you take it?",
        hint: "Sige po, kukunin ko.",
      },
    };
  }

  const words = text.split(" ");
  const mentioned = (["mangga", "saging", "pinya"] as const).filter((fruit) => words.includes(fruit));
  const fruit =
    mentioned.length === 1 ? mentioned[0] : state.stage === "price" && mentioned.length === 0 ? state.fruit : null;

  if (fruit === "mangga") {
    return state.stage === "request"
      ? { ...soldOut, understood: { intent: "You asked about mangoes.", example: "May mangga po ba kayo?" } }
      : soldOut;
  }
  if (fruit && asksPrice) {
    const intent =
      state.stage === "substitute" ? "You chose an alternative and asked the price." : "You asked the price.";
    return {
      state: { stage: "decision", fruit },
      vendor: quote(fruit),
      understood: { intent, example: `Magkano po ang ${fruit}?` },
    };
  }
  if (fruit && state.stage !== "price") {
    return {
      state: { stage: "price", fruit },
      vendor: {
        text: `May ${fruit} po kami rito.`,
        translation: `We have ${fruit === "saging" ? "bananas" : "pineapples"} here.`,
        hint: `Magkano po ang ${fruit}?`,
      },
      understood: { intent: "You chose a fruit.", example: `Pabili po ng ${fruit}.` },
    };
  }
  if (state.stage === "price" && fruit) {
    return {
      state: { stage: "price", fruit },
      vendor: {
        text: `Tungkol po ba sa presyo ng ${fruit} ang tanong ninyo?`,
        translation: `Are you asking about the price of the ${fruit === "saging" ? "bananas" : "pineapples"}?`,
        hint: `Magkano po ang ${fruit}?`,
      },
    };
  }
  return {
    state,
    vendor: {
      text: "Aling prutas po ang gusto ninyo?",
      translation: "Which fruit would you like?",
      hint: state.stage === "request" ? MARKET_OPENING.vendor.hint : soldOut.vendor.hint,
    },
  };
}
