import { describe, expect, it } from "vitest";
import { MARKET_OPENING, replyAtMarket } from "./market";

describe("market role-play", () => {
  it("runs a market conversation through a substitution, price and purchase", () => {
    const soldOut = replyAtMarket(MARKET_OPENING.state, "May mangga po ba kayo?");
    expect(soldOut.state.stage).toBe("substitute");
    expect(soldOut.vendor.text).toContain("Ubos na po ang mangga");

    const replacement = replyAtMarket(soldOut.state, "Saging na lang po.");
    expect(replacement.state).toEqual({ stage: "price", fruit: "saging" });
    const price = replyAtMarket(replacement.state, "Magkano pô ang isa?");
    expect(price.state).toEqual({ stage: "decision", fruit: "saging" });
    expect(price.vendor.translation).toContain("Five pesos");
    expect(replyAtMarket(price.state, "Magkano po ulit?").vendor).toEqual(price.vendor);

    const purchase = replyAtMarket(price.state, "Sige po, kukunin ko.");
    expect(purchase.state.stage).toBe("done");
    expect(purchase.understood?.intent).toBe("You agreed to buy the fruit.");
  });

  it("recognizes a combined price question and accepts a polite refusal", () => {
    const soldOut = replyAtMarket(MARKET_OPENING.state, "Pabili po ng mangga.");
    const price = replyAtMarket(soldOut.state, "Magkano po ang pinya?");
    expect(price.state).toEqual({ stage: "decision", fruit: "pinya" });
    expect(price.vendor.translation).toContain("Forty pesos");
    expect(price.understood?.intent).toBe("You chose an alternative and asked the price.");

    const declined = replyAtMarket(price.state, "Hindi na lang po, salamat.");
    expect(declined.state.stage).toBe("done");
    expect(declined.understood?.intent).toBe("You declined the offer.");
  });

  it("asks for clarification when the needed information is missing or ambiguous", () => {
    const noFruit = replyAtMarket(MARKET_OPENING.state, "Magkano po?");
    expect(noFruit.state.stage).toBe("request");
    expect(noFruit.understood).toBeUndefined();
    const twoFruits = replyAtMarket(MARKET_OPENING.state, "Saging o pinya po.");
    expect(twoFruits.state.stage).toBe("request");
    const price = replyAtMarket(MARKET_OPENING.state, "Magkano ang saging?");
    expect(replyAtMarket(price.state, "Salamat po.").state.stage).toBe("decision");
  });
});
