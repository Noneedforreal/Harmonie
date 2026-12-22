# harmonie search helper

A tiny Cloudflare Worker that lets Chorus search the whole web and read the pages it finds.

Browsers don't let one website read another website's pages. That protects you, but it also means harmonie can't search the web or open a page by itself. This Worker can. For each question, it asks a search engine, reads the top pages, and hands them to harmonie. Your device then reads them and picks out the answer.

Without it, Chorus still works. It answers from Wikipedia, Wikidata, Wiktionary, research papers and Hacker News, which it asks straight from your device.

## What it does

- It searches with DuckDuckGo, or with Bing if DuckDuckGo doesn't answer.
- It reads the top 6 pages, up to 180 KB of each, in under 8 seconds. It skips sites that show little to a program, such as YouTube, Facebook, Instagram, TikTok and X. Those still appear in the results.
- It sends harmonie the results and the pages as the sites sent them. Your device keeps only each page's text. Nothing on a page runs, and no picture or script on it loads.
- It keeps nothing, and needs no keys, settings or storage.
- It only answers harmonie's page (`https://noneedforreal.github.io`, plus `localhost` for testing). One internet address can search at most 30 times a minute.
- The sites see the Worker, not you. The search engine sees the question and your language setting, but not who asked. Cloudflare can see the question and which pages were read.
- The free plan allows 100,000 requests a day. Each question is one request.

## Set it up (about 5 minutes, free)

Use the same Cloudflare account as your **harmonie-push** Worker. harmonie finds the helper from the push relay's address, so the two must share the same `workers.dev` subdomain.

1. Sign in at [dash.cloudflare.com](https://dash.cloudflare.com).
2. In the menu on the left, open **Workers & Pages**. You can also search for it at the top.
3. Select **Create application**, then **Start with Hello World!**, then **Get started**.
4. Name it exactly `harmonie-search`, and select **Deploy**.
5. Select **Edit code**. Delete all the code in the editor.
6. Paste in [worker.js](worker.js) from this folder. On GitHub, use the **Copy raw file** button at the top right of the file. Then select **Deploy**.
7. Open `https://harmonie-search.<your-subdomain>.workers.dev/check`. It searches for "How tall is Mount Everest?", reads three pages, and ends with **It works: Chorus can search the web.** To try another question, add it to the address: `/check?q=who painted the mona lisa`.

That's all. harmonie starts using it straight away: ask Chorus something, and its sources include web pages. **How Chorus works**, under an answer, says whether the helper is on.

Button names in Cloudflare's dashboard change from time to time, so yours may differ a little.

If harmonie ever moves to another address, add it to `PAGES` at the top of `worker.js`.

### If the check says no search engine answered

Search engines sometimes refuse programs, more often from busy addresses like Cloudflare's. Chorus then answers from its other sources and tries the web again 10 minutes later. Usually it works again on its own.

To make it steadier, you can add a [Brave Search API](https://brave.com/search/api/) key. The helper then asks Brave first, and still uses DuckDuckGo or Bing when Brave doesn't answer. Brave charges for searches, but gives $5 of credit each month, which covers about 1,000 questions, and it asks for a card when you sign up. Prices change, so check Brave's page first.

1. Make a key on Brave's site.
2. In Cloudflare, open your **harmonie-search** Worker, then **Settings**, then **Variables and Secrets**.
3. Add a **Secret** named `BRAVE_KEY`, with your key as its value, and deploy.

## Testing

`worker.js` is a plain [module Worker](https://developers.cloudflare.com/workers/runtime-apis/handlers/fetch/). It was tested in Cloudflare's own runtime, [workerd](https://github.com/cloudflare/workerd), through Miniflare, with stand-in search engines and sites:

- the search engines' answers, and switching to the next engine when one fails, is slow or gives too few results;
- reading pages: size limits, time limits, redirects, pages that aren't web pages, and character sets;
- only harmonie's page can use it, and the limit of 30 searches a minute;
- nothing the helper sends can run in a browser that opens it directly.

The real search engines couldn't be reached from where it was tested, so the `/check` page above is the first real test.
