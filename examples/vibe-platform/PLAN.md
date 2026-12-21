# Fern experiments

Give a first-time visitor a useful app before asking them to set up an assistant.
Keep the code, terminal and Cloudflare controls available under Advanced.

## Verified in this branch

- [x] [Share three reviewed blueprints](share/README.md) by link. Test concurrent signups, private RSVPs, read-only shifts, republishing and revocation with guests online.
- [x] Pick a blueprint without a prompt. Save a favorite, customize a rota and export an approved week. A shared blueprint starts with fresh answers.
- [x] Play High ground across two browsers, reload the winning position and confirm a third browser at a different table stays independent.
- [x] Start a signup sheet, keep a reply list and run a waitlist with no account.
- [x] Come back to the gallery, rename an app and open a second independent copy.
- [x] Describe a new app, build a lap counter with Codex Site tools, edit both sides, and verify two laps after reload.
- [x] Offer setup instructions for Rook and Claude Desktop. Prove an edit over the local stdio relay.
- [x] Keep the first model read short. Load versioned examples only on demand.
- [x] Compile Tailwind locally. Check styles in the preview, ZIP and simulated Cloudflare upload.
- [x] Check phone layout, keyboard, browser history, storage errors and old project URLs.
- [x] Send competing requests for one remaining shift to the packaged Worker in workerd. Check for one success and one conflict.

## Next experiments

- [ ] Give a restaurant owner, shift lead and viewer different permissions. Separate draft source from published versions and shared data. Test invite revocation with an open socket.
- [ ] Use [Google sign-in](https://developers.google.com/identity/openid-connect/openid-connect) for identity. Request calendar access separately. Test reschedules, cancellations, timezone changes and push opt-out.
- [ ] Compare self-hosting within [Workers Free limits](https://developers.cloudflare.com/durable-objects/platform/pricing/) with a managed plan for private invites, versions and backups. Test [subscription webhooks](https://docs.stripe.com/billing/subscriptions/webhooks) in test mode. Confirm usage limits, deletion and backup recovery before charging.
- [ ] Keep hosting limited to reviewed templates until generated code runs in separate tenants. Validate [Workers for Platforms](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/) isolation and [costs](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/platform/pricing/) before accepting uploads.
- [ ] With two signed-in people, claim the same last spot. Verify one winner, a waitlist, revocation and a compatible rollback during a write. See Cloudflare’s [dynamic agents example](https://github.com/cloudflare/agents/tree/4a34d575f859d6e65d786e386749d4a510c411d6/examples/next/dynamic-agents).
- [ ] Use [voice input](https://github.com/cloudflare/agents/tree/4a34d575f859d6e65d786e386749d4a510c411d6/examples/voice-input) for an editable transcript. Explain where audio goes before requesting the mic.
- [ ] Ask a supported Chrome assistant to make an edit. Confirm tool discovery, cancellation and reload before advertising Gemini support. [Chrome WebMCP](https://developer.chrome.com/docs/ai/webmcp)
- [ ] Compare external editing with an optional [AI SDK tool loop](https://ai-sdk.dev/docs/agents/building-agents) that calls the same workspace tool. Count turns, text sent, time to a working preview and cost. Test limits, cancellation and one-click recovery.
- [ ] Try [ChatGPT plan usage](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) in a local helper with its own loopback callback and OS credential store. Keep plan access separate from identity and show usage limits. Test [hosted sign-in](https://developers.openai.com/siwc/website) only with an approved client.
- [ ] For [API keys](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety), keep credentials in a separate trusted service. Isolate generated code and require consent before sharing any files. Test with dummy credentials first.
- [ ] Turn the reply list into a Thursday digest with read-only inbox consent, a timezone, pause, disconnect and a visible last-run result. Test with the tab closed. Sending needs a separate action.
