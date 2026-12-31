/**
 * Test-only (never imported by app code): a small valid story file for schema, grading, client-view and loader
 * tests. It has 8 lines (two of them questions) and 4 questions, and ends on the speaker match.
 */
export function storyFixture() {
  return {
    slug: "sa-bahay",
    unit: "unang-hakbang",
    order: 1,
    title: "Sa Bahay",
    titleEn: "At home",
    reviewNote: "Test fixture.",
    speakers: [
      { id: "ana", name: "Ana" },
      { id: "lola", name: "Lola" },
    ],
    steps: [
      { type: "line", tl: "Umaga sa bahay.", en: "Morning at home." },
      { type: "line", speaker: "ana", tl: "Magandang umaga po!", en: "Good morning!" },
      { type: "line", speaker: "lola", tl: "Kumusta ka?", en: "How are you?" },
      { type: "meaning", prompt: "What does Lola ask?", options: ["How Ana is", "Where Ana is"], answer: "How Ana is" },
      {
        type: "missing_word",
        speaker: "ana",
        tl: "Mabuti po. Gutom po ako.",
        en: "I'm fine. I'm hungry.",
        blank: "Gutom",
        options: ["Gutom", "Paalam", "Salamat"],
      },
      { type: "line", speaker: "lola", tl: "May kanin at isda.", en: "There's rice and fish." },
      {
        type: "order",
        speaker: "ana",
        tl: "Salamat po, Lola!",
        en: "Thank you, Lola!",
        alternates: ["Lola, salamat po!"],
      },
      { type: "line", speaker: "lola", tl: "Kain tayo!", en: "Let's eat!" },
      { type: "line", tl: "Masarap ang isda.", en: "The fish is delicious." },
      {
        type: "match_speakers",
        quotes: [
          { speaker: "lola", tl: "Kain tayo!" },
          { speaker: "ana", tl: "Magandang umaga po!" },
        ],
      },
    ],
  };
}
