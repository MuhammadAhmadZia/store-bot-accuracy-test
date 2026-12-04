# Changelog

## 0.1.0 (unreleased)

First release.

- Builds a reproducible question suite (seeded) from your catalog (live Shopify or WooCommerce, or a feed or export file) and a store facts file.
- Ten topics: prices, stock, colors and sizes, products you do not sell, returns, shipping, payments, correcting false claims, discounts and codes, and your own questions.
- Rule-based grading: money in all common formats and currencies, negation-aware yes/no, days and weeks, coupon codes and discount percentages. Every answer is correct, wrong (with the reason) or needs a human look.
- Bots: OpenAI-compatible endpoints, any JSON HTTP endpoint (body template and reply path), a JavaScript module, or answers collected by hand in a spreadsheet.
- Repeat runs with the strictest result winning, and inconsistent answers listed.
- Text, Markdown and JSON reports. `--fail-on` and `--min-score` for CI.
