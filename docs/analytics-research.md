# Anonymous usage analytics: research

Researched 2026-12-22 against v1.6.5. Nothing is implemented yet.

## Recommendation

Add it as **opt-in, one report per week, no identifier**, sent to a small
endpoint you own that stores **only counters**.

- **Opt-in** because Chrome Web Store policy asks for it, and EU law points the
  same way. Off by default, asked once in the popup.
- **Weekly report** instead of an event stream. Each install sends at most one
  report per calendar week, so the number of reports *is* the number of active
  opted-in installs. No install ID is needed to count people.
- **Counters** instead of rows. The endpoint adds 1 to `(week, version, metric,
  value)` and discards the report. About 25 settings together can single out one
  install; separate counters cannot be put back together.
- **Cloudflare Worker + D1** (its SQL database) as the default host. The free
  tier is enough. Any server you already run works equally well.

It needs no new permission, no SDK and no dependency.

The cost: only people who say yes are counted, so read the numbers as "among
those who share". You also get no funnels, no retention curves, and no "people
who use X also use Y".

## What you already have for free

The Chrome Web Store dashboard reports installs and uninstalls, impressions,
weekly users by region, language, OS and version, and enabled vs disabled
[[1]](#sources). The store API can also return impressions, installs,
uninstalls, page views and users [[2]](#sources).

So analytics should not collect any of that again, except version. What the
store cannot tell you is **which features people use**.

## What the rules require

### Chrome Web Store

| Rule | Consequence here |
| --- | --- |
| Since 1 August 2026, collected user data must be "strictly necessary to the extension's disclosed single purpose" [[3]](#sources) | Collect only what informs this extension's own features |
| "Related operational purposes" are allowed, such as "maintaining, securing, or measuring the performance and reliability of those features" [[4]](#sources) | The basis for doing this at all. Feature *popularity* is not named, so this is a **grey area**; see Risks |
| Limited Use also covers data that is "aggregated, anonymized, de-identified, or derived" [[4]](#sources) | "It's anonymous" is not an exemption |
| Disclosure and consent must be in the product's own interface, need a specific action, and cannot sit only in a privacy policy [[5]](#sources) | A pre-ticked box or a policy edit is not enough: opt-in |
| Practice changes after installation must be prominently disclosed too [[3]](#sources)[[6]](#sources) | Existing users must be asked as well, not only new ones |
| From January 2027 the dashboard gets an "I do not collect any user data" checkbox, an "Other user data" category, and a mandatory privacy policy URL, with a four-week transition [[2]](#sources) | Declare analytics there ("User activity" or "Other user data"). The "do not collect" box is then unavailable |

A troubleshooting page says disclosure in the store listing is sufficient; the
FAQ says it is not. This document follows the stricter one.

### EU and UK

- **EU:** the ePrivacy rule (Article 5(3)) protects "information", not only
  personal data, and covers software that tells a device to send data to an
  endpoint [[7]](#sources). Reading stored settings and sending them therefore
  falls under it even with no ID. France exempts narrow audience measurement
  [[8]](#sources), but that is one country.
- **EU reform:** the Council's position of 21 October 2026 adds a consent
  exemption for audience measurement [[9]](#sources). I found no Parliament
  position, so it is not law.
- **UK:** since 5 February 2026 [[10]](#sources) statistics used to improve a
  service can go without consent, with clear information and a simple, free way
  to object [[11]](#sources).

Opt-in satisfies all of these at once. This is a reading of the sources, not
legal advice.

## What to send

One JSON object per week. Every value comes from a fixed list.

| Group | Fields | Question it answers |
| --- | --- | --- |
| Install | version; age bucket (first week / first month / older) | Do people stay on old versions? Do newcomers use it differently? |
| Settings | on/off toggles; `theme`, `font`, `radius`, hero styles; player background, colours, motion; clock; idle opening | Which defaults are wrong? Which themes and visuals earn their upkeep? |
| Use this week, bucketed (0 / 1–2 / 3–9 / 10+) | player opened by button, player opened by idle, lyrics shown, queue shown, popup opened | Is the player worth the 1.8 and 2.0 roadmap work? |
| Reliability | counts of: lyrics found / not found / failed, bar button could not be placed | Has SoundCloud changed its page? |

The reliability group fits Chrome's wording best, and gives early warning when
SoundCloud changes its markup.

**Never send:** track, artist or playlist names; page addresses; account
details; custom colours or preset names (report just `custom`); the star rating
given in the review prompt; exact times; free text; error messages (they can
contain addresses); any ID.

## Where to send it

| Option | Free allowance | Fit |
| --- | --- | --- |
| **Worker + D1 counters** (recommended) | 100,000 requests and 100,000 rows written per day, 500 MB per database [[12]](#sources) | Stores totals only and keeps them as long as you like. You write about 60 lines plus a query or small page to read it |
| Workers Analytics Engine | 100,000 points per day [[13]](#sources) | Keeps one row per report, and only for three months [[14]](#sources): too short to compare releases |
| Aptabase | 20,000 events per month; EU hosting [[15]](#sources) | Least work, ready dashboard, has a browser-extension SDK [[16]](#sources). The SDK repository is small (22 stars) and I could not confirm it is maintained |
| PostHog | 1 million events per month, 1 year kept; EU hosting; new EU projects discard IPs [[17]](#sources) | Best analysis tools, built around following individuals, which this design avoids |
| TelemetryDeck | 50,000 events per month [[18]](#sources) | Built for apps; expects a user identifier, which it hashes |
| Plausible | None found; custom properties need the Business plan, from $19/month [[19]](#sources) | Built for websites; paid for the one feature needed |
| Google Analytics 4 | Not checked | The route Chrome's own guide documents, but it keeps a permanent `client_id` per install [[20]](#sources). Conflicts with "no trackers" in `PRIVACY.md` |

**Capacity:** 25 counters per report means about 4,000 reports a day on the free
plan, or about 28,000 sharing installs a week if spread evenly. Assume half that
if index updates count as writes (not checked).

## How it fits this codebase

**No new permission, tested.** An unpacked extension with no `host_permissions`
posted JSON from its service worker to a server that answers with CORS headers,
in the bundled Chromium. Without those headers it failed. The LRCLIB lookup in
`background.js` already relies on this. Do *not* add the endpoint to
`host_permissions`: a new permission that triggers a warning disables the
extension until each user accepts [[21]](#sources).

**No `alarms` permission either.** The worker already wakes on SoundCloud
navigation, so it can check then whether this week's report is due.

**What the server sees anyway.** In that test the request carried `User-Agent`,
`Accept-Language` and the extension's origin, plus the sender's IP address like
any request. The endpoint must ignore them. New Workers have logging **on** by
default at 100% [[22]](#sources), so set `observability.enabled = false`.

| Where | Change |
| --- | --- |
| New `shared/usage.js` | Builds the report from settings and counts; one list of allowed fields, used by the tests too |
| `background.js` | Adds up counts sent by the page, sends when due, clears the counts |
| `chrome.storage.local` | `scxUsage`: consent, this week's counts, last week sent. Local, so agreeing on one computer does not enable it on another |
| `popup/` | Toggle, off by default, with a "See what's sent" view of the real report; a one-time question with two equal buttons |
| Worker (separate folder, not in the zip) | Rejects unknown fields and values, adds to counters |

Rules for the behaviour: count nothing before consent; turning it off deletes the
counts at once and sends nothing more; a failed send is dropped, not queued.
Ask at a different time from What's new, the cover permission question and the
review prompt (third popup opening).

**Promises that become untrue** and must change in the same release:

- `PRIVACY.md`: "does not collect … analytics", "No analytics or telemetry",
  "do not operate a backend that receives this data", "The only data that leaves
  your browser is the lyrics lookup"
- `store/LISTING.md`: the "Remote code / user data" answers
- `ROADMAP.md`: "stores only preferences"

## Risks

- **Store review.** Feature popularity is not clearly "performance and
  reliability". Reduce the risk by leading with the reliability group, keeping
  the list short and asking first. A stricter first version would send only
  version and the reliability group.
- **Trust.** The current policy promises no analytics. Existing users will notice
  the change, so say plainly what is sent.
- **Low numbers.** Few people may opt in. Hide any counter below about 10 and do
  not decide on small differences.
- **Fake data.** Anyone can post to a public endpoint, whichever host you pick.
  Fixed values and a rate limit contain it; they do not prevent it.

## Existing gap, unrelated to analytics

The FAQ asks extensions that handle user data to show a Limited Use compliance
statement on the project homepage or one click away [[5]](#sources). The lyrics
lookup already sends track details to LRCLIB, and no Markdown file in this
repository has that statement. The product homepage was not checked.

## Sources

The documentation sites are blocked from the environment this was written in.
Except for [16], the pages were read as search-engine extracts limited to the
official sites, not opened in full. **Read 3, 4 and 5 in full before
submitting**; extracts of different ages disagreed in places.

1. [Revamping Analytics in the Developer Dashboard](https://developer.chrome.com/blog/cws-analytics-revamp), [Store listing metrics](https://developer.chrome.com/docs/webstore/metrics)
2. [Chrome Web Store updates, December 2026](https://developer.chrome.com/blog/cws-updates-dec-2026)
3. [Chrome Web Store policy updates, 2026](https://developer.chrome.com/blog/cws-policy-updates-2026)
4. [Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use)
5. [User data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq); the conflicting page is [Troubleshooting](https://developer.chrome.com/docs/webstore/troubleshooting)
6. [Disclosure Requirements](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements)
7. [EDPB Guidelines 2/2023, v2.0](https://www.edpb.europa.eu/system/files/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf)
8. [CNIL: audience measurement tools](https://www.cnil.fr/fr/cookies-solutions-pour-les-outils-de-mesure-daudience), [CNIL: mobile applications](https://www.cnil.fr/sites/cnil/files/2025-05/recommendation-mobiles-app.pdf)
9. [Council press release, 21 October 2026](https://www.consilium.europa.eu/en/press/press-releases/2026/10/21/digital-rulebook-council-agrees-position-to-simplify-data-protection-privacy-and-cyber-reporting-rules/)
10. [SI 2026/82](https://www.legislation.gov.uk/uksi/2026/82/made)
11. [ICO: What are the exceptions?](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guidance-on-the-use-of-storage-and-access-technologies/what-are-the-exceptions/)
12. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/)
13. [Analytics Engine pricing](https://developers.cloudflare.com/analytics/analytics-engine/pricing/)
14. [Analytics Engine limits](https://developers.cloudflare.com/analytics/analytics-engine/limits/)
15. [Aptabase pricing](https://aptabase.com/pricing)
16. [Aptabase browser extension SDK](https://github.com/aptabase/aptabase-js/blob/main/packages/browser/README.md) (opened directly)
17. [PostHog pricing](https://posthog.com/pricing.md), [PostHog Cloud EU](https://posthog.com/blog/posthog-cloud-eu)
18. [TelemetryDeck plans](https://dashboard.telemetrydeck.com/plans), [anonymization](https://telemetrydeck.com/docs/articles/anonymization-how-it-works/)
19. [Plausible](https://plausible.io/)
20. [Use Google Analytics in extensions](https://developer.chrome.com/docs/extensions/how-to/integrate/google-analytics-4)
21. [Permission warning guidelines](https://developer.chrome.com/docs/extensions/develop/concepts/permission-warnings)
22. [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)
