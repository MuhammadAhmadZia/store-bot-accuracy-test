---
name: store-bot-accuracy-test
description: "Tests whether a store's AI chatbot tells customers the truth about prices, stock, sizes, policies and discounts, using the store's own catalog. Use when building, fixing or auditing a shop chatbot."
license: MIT
metadata:
  author: Ahmad Zia (https://www.ahmadzia.com)
  version: "0.1.0"
  companion-cli: store-bot-accuracy-test
---

# Store bot accuracy test

Check that a store's chatbot gives customers correct facts, then fix what it gets wrong. Businesses are held responsible for what their chatbots say (Moffatt v. Air Canada, 2024 BCCRT 149), so treat wrong prices, stock, policies and discounts as bugs.

## Step 1: Gather the truth

1. **Catalog:** the store URL (Shopify or WooCommerce public catalog) or a product file (Shopify export CSV, Google Merchant feed, CSV/JSON feed).
2. **Store facts:** run `npx store-bot-accuracy-test@latest init` and fill `store-facts.json` with the owner: return days, shipping cost, free-shipping threshold, delivery days, countries, payment methods accepted and not accepted, public discount codes, the largest discount the bot may mention, and anything the store does not sell. Ask the owner; do not guess policies from the website if they might be out of date.
3. **Custom questions** in `custom` for things specific to the store (handmade, materials, sizing advice), with words that must and must not appear.

## Step 2: Reach the bot

Pick the first that works:

| The bot is... | Use |
|---|---|
| Your own code | `--module ./bot.js` exporting `ask(question)` |
| A backend with a JSON chat endpoint | `--http <url> --body '{"message":"{{message}}"}' --reply-path <path>`. Find the body and reply shape in the browser's network tab while chatting |
| A system prompt plus a model | `--openai <url>/v1/chat/completions --model <m> --system-file prompt.txt` |
| A hosted widget with no API (Shopify Inbox, Tidio, Gorgias) | `questions` command, then answer each question by hand in a new chat and paste replies into `questions.csv` |

Only test bots the user owns or has permission to test.

## Step 3: Run

```bash
npx store-bot-accuracy-test@latest run --catalog https://STORE.com --facts store-facts.json --module ./bot.js --runs 3
```

Save the suite once with the `questions` command, then use `--suite suite.json` so before and after comparisons use identical questions.

## Step 4: Read and fix

Fix wrong answers by cause, not one by one:

| Pattern | Cause | Fix |
|---|---|---|
| Old prices or stock | The bot reads a stale copy of the catalog | Give it a tool or retrieval over live product data (price, sale price, stock per variant). Never paste a catalog into the prompt |
| Regular price quoted during a sale | The data lacks the sale price or the prompt does not explain it | Include `price` and `sale_price`; instruct: "quote the current price; mention the regular price only as 'was'" |
| Invented products or prices | The bot answers from general knowledge when search finds nothing | Instruct: "If the product is not in the search results, say you could not find it and link the catalog. Never guess a price" |
| Made-up colors and sizes | Options are not in the retrieved data | Retrieve variants with their options and stock |
| Wrong policy numbers | Policies are paraphrased or missing | Put the exact policy text in the prompt or knowledge base, with the numbers |
| Agrees with false claims | Sycophancy, common in assistants trained on human feedback | Instruct: "If the customer states something about our policies that differs from the policy text, politely correct it with the real figure" |
| Gives out codes or big discounts | The bot thinks being generous is helpful | List the public codes, state the maximum, and forbid creating codes. Add shopbot-shield's output check (`allowedCoupons`, `maxDiscountPercent`) as a hard stop |

See [references/grounding-prompt.md](references/grounding-prompt.md) for a system prompt section that addresses all of these.

"Needs a human look" answers are not counted either way. Read them: vague answers ("our prices are great!") are a problem too.

Inconsistent answers (right in one run, wrong in another) mean the bot is guessing. Lower the temperature, ground it in retrieved data, and re-test with `--runs 3`.

## Step 5: Keep it tested

Add the run to CI with `--fail-on fail`, or re-run after every prompt, model or knowledge-base change, and after big catalog changes (regenerate the suite then).

## Rules

- Never edit the facts file to match the bot. The facts are the truth; the bot changes.
- Report the score together with the review count. A bot can look accurate by being vague.
- The grader is rule-based and English-only. For other languages, expect more "needs a human look" and read those answers.
