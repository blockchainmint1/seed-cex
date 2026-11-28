# Listing deck

- The /list hero deck lives in src/components/deck/ (slides at a fixed 1920×1080, EmbeddedDeck player, deck prices/claims in terms.ts, tested); its styles are scoped to .deck-theme in src/styles.css and the downloadable PDF is pre-rendered from the same slides (src/assets/deck/). Why: deck tokens must not leak into site colours, and the PDF must match what the page shows — re-render it whenever slides or terms change.
