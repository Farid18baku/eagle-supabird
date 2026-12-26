# SupaBird: Schedule Posts (plugin for Eagle)

Select images or videos in Eagle, open the plugin, write a caption, pick the social set and networks, and choose
**Save as draft** (default), **Next free slot**, or a date and time.

## Outside service, account and price

This plugin needs [SupaBird](https://supabird.io), an outside online service, and your own SupaBird API key.
SupaBird is a paid app with a free trial; there is no free plan. Nothing is sold inside the plugin.

## What leaves your computer

Only when you press the send button: the listed files and your caption, chosen social set, networks and time go
over HTTPS to `api.supabird.io` (videos go to the storage link SupaBird gives, on Cloudflare R2).
When you connect or open the plugin, your key is sent to `api.supabird.io` to read your account name and social sets.
There is no analytics or tracking. The API key is stored on this computer in the plugin's local storage;
**Disconnect** removes it. [Privacy policy](https://supabird.io/privacy).

## Setup

1. In SupaBird, open Profile, then API & Apps, and create an API key.
2. Paste it into the plugin and press **Test connection and save**.

## Limits

- PNG, JPEG, GIF and WebP images under 15 MB; MP4 and MOV videos up to 512 MB.
- Up to 20 files per post. Each network has its own limits; SupaBird says which networks can't take a file.
- Scheduling to TikTok asks who can see the post and for consent to TikTok's Music Usage Confirmation.
- The interface is in English.

## Development

- `plugin/` is what gets packaged. Plain JavaScript, no build step, no dependencies.
- `npm test`: unit tests against a mock API.
- `node test/live.js <keyfile> <image> [video]`: live check that only reads and saves a draft.
- To run it in Eagle: toolbar **Plugin** button, **Developer Options**, **Import local project**, pick `plugin/`.

MIT license.
