# harmonie search helper

A tiny Cloudflare Worker that lets Chorus search the whole web and read the pages it finds.

Browsers don't let one website read another website's pages. That protects you, but it also means harmonie can't search the web or open a page by itself. This Worker can. For each question, it asks Brave Search through its official API, reads the top pages, and hands them to harmonie. Your device then reads them and picks out the answer.

Without it, Chorus still works. It answers from Wikipedia, Wikidata, Wiktionary, research papers and Hacker News, which it asks straight from your device.

## What it does

- It searches with [Brave's Search API](https://brave.com/search/api/), with your key. That is the official way for a program to search: search engines don't allow programs to read their result pages, so the helper doesn't.
- Before it reads a page, it reads the site's `robots.txt`, as search engines do, and leaves the page alone if the site asks programs not to read it (the rules for `harmonie-search`, or else for every program). It follows the standard, [RFC 9309](https://www.rfc-editor.org/rfc/rfc9309): a site whose `robots.txt` can't be read right now is left alone too, and the rules are kept for a day.
- It reads the top 6 pages, up to 180 KB of each, in under 8 seconds. It skips sites that show little to a program, such as YouTube, Facebook, Instagram, TikTok and X. Those still appear in the results.
- It sends harmonie the results and the pages as the sites sent them. Your device keeps only each page's text. Nothing on a page runs, and no picture or script on it loads.
- It keeps nothing: no questions, no results, no pages. Brave's terms don't allow storing its results anyway, and harmonie doesn't (your device keeps only your last 8 questions).
- It only answers harmonie's page (`https://noneedforreal.github.io`, plus `localhost` for testing). One internet address can search at most 30 times a minute.
- It tells sites who it is: its name, `harmonie-search`, and a link to harmonie, so a site can write rules for it.
- The sites see the Worker, not you. Brave sees the question and your language setting, but not who asked. Cloudflare can see the question and which pages were read.
- Cloudflare's free plan allows 100,000 requests a day. Each question is one request, and one search on Brave.

## Set it up (about 10 minutes)

Use the same Cloudflare account as your **harmonie-push** Worker. harmonie finds the helper from the push relay's address, so the two must share the same `workers.dev` subdomain.

1. Sign in at [dash.cloudflare.com](https://dash.cloudflare.com).
2. In the menu on the left, open **Workers & Pages**. You can also search for it at the top.
3. Select **Create application**, then **Start with Hello World!**, then **Get started**.
4. Name it exactly `harmonie-search`, and select **Deploy**.
5. Select **Edit code**. Delete all the code in the editor.
6. Paste in [worker.js](worker.js) from this folder. On GitHub, use the **Copy raw file** button at the top right of the file. Then select **Deploy**.
7. Get a key from Brave: sign up at [api-dashboard.search.brave.com](https://api-dashboard.search.brave.com), choose the **Search** plan, and make an API key.
8. Back in Cloudflare, open your **harmonie-search** Worker, then **Settings**, then **Variables and Secrets**, then **Add**. Choose the type **Secret**, name it exactly `BRAVE_KEY`, paste your key as its value, and select **Deploy**. A secret can't be read back, not even by you, and it never leaves Cloudflare.
9. Open `https://harmonie-search.<your-subdomain>.workers.dev/check`. It searches for "How tall is Mount Everest?", reads three pages, and ends with **It works: Chorus can search the web.** To try another question, add it to the address: `/check?q=who painted the mona lisa`.

That's all. harmonie starts using it straight away: ask Chorus something, and its sources include web pages. **How Chorus works**, under an answer, says whether the helper is on.

Button names in Cloudflare's dashboard change from time to time, so yours may differ a little.

If harmonie ever moves to another address, add it to `PAGES` at the top of `worker.js`.

### What Brave costs, and keeping it at zero

Brave charges for each search, but gives $5 of credit each month, which covers about 1,000 questions. It asks for a card when you sign up. Prices and plans change, so read Brave's page before you choose.

- If Brave's dashboard lets you set a monthly limit, set it to the free credit, so you never pay more.
- Anyone who finds the helper's address can make it search, up to 30 times a minute from one internet address, and those searches use your credit. A limit protects you from that too.
- When Brave refuses a search (no credit left, a wrong key, or too many at once), the helper says why, and Chorus answers from its other sources and tries the web again later. The `/check` page says what Brave answered.
- Read Brave's terms when you sign up. Chorus names Brave Search under every answer that used web pages, and nothing stores Brave's results.

### If the check says something else

- **No search key yet:** the secret isn't there. Check its name is exactly `BRAVE_KEY`, and deploy again.
- **Brave refused the search (401, 403 or 422):** the key is wrong, or the plan has no credit left. Make a new key in Brave's dashboard and replace the secret.
- **Brave asks to slow down (429):** too many searches at once, or the month's credit is used up.

## Testing

`worker.js` is a plain [module Worker](https://developers.cloudflare.com/workers/runtime-apis/handlers/fetch/). It was tested in Cloudflare's own runtime, [workerd](https://github.com/cloudflare/workerd), through Miniflare, with stand-in search engines and sites:

- Brave's answers, with and without a key, and when Brave is down, slow, or refuses the key or the number of searches;
- `robots.txt`: rules for `harmonie-search` and for every program, the longest rule winning, `*` and `$`, a `robots.txt` that can't be read, and a page that moves to a site that says no;
- reading pages: size limits, time limits, redirects (each one checked, and never into a home network), pages that aren't web pages, and character sets;
- only harmonie's page can use it, and the limit of 30 searches a minute;
- nothing the helper sends can run in a browser that opens it directly.

Brave couldn't be reached from where it was tested, so the `/check` page above is the first real test.
