# TikTok, Shorts and YouTube

Set `preset` on an output in `promo.json`. Any value beside it wins over the preset.

| Preset | Makes |
|---|---|
| `tiktok` | 1080x1920 video with the phone safe area |
| `tiktok-cover` | 1080x1920 image with the phone safe area |
| `youtube-1440p` | 2560x1440 video |
| `youtube-1080p` | 1920x1080 video |
| `youtube-short` | 1080x1920 video, up to 3 minutes, with the phone safe area |
| `youtube-thumbnail` | 1280x720 image under 2 MB |

The phone safe area keeps words clear of the app's buttons and caption: 160 from the top, 140 from the right, 480 from the bottom and 60 from the left. These are careful estimates. TikTok's real margins change with the caption length and only come as [a template to download](https://ads.tiktok.com/help/article/tiktok-auction-in-feed-ads), so set `margins` on the output if the user has it. YouTube's settings follow [its upload advice](https://support.google.com/youtube/answer/1722171).

## TikTok

A TikTok is its own film, never a landscape film cropped or reframed. It should look like it was made by someone on the app, not like an advert.

- The first frame already shows the payoff, a problem or a question, with movement and words on screen. No logo, no fade in.
- Something changes at least every two seconds: a cut, a zoom, a reveal, a new caption.
- Speak like a person. Use short sentences, "you", and dry humour if it fits.
- Put the words on screen with `captions()`, big and in the middle or lower middle of the safe area. Vary their colours, font and size to suit the post.
- Fill the height of the frame. Stack things or go close, and avoid small wide subjects.
- End in a way that runs into the first frame, so it loops. Skip the end card, and put the call to action in the caption.
- Write the caption with one line that adds something, and three to five specific tags. Suggest adding a trending sound in the app at low volume if it suits the post.

Several posts are several films, each in its own folder under `films/` with its own concept, hook, look and score. Give each one a different format from [direction.md](direction.md). Someone scrolling past two of them should not guess they came from one batch, unless the user asks for a series.

## YouTube

- The hook takes the first five seconds, then the video keeps the promise the title makes.
- Leave the last 5 to 20 seconds simple on the right and lower half if the user wants end-screen cards.
- Give the thumbnail its own small folder under `films/`, with one subject and at most four words, readable at 160 px wide. It does not have to be a frame of the film. A TikTok cover can work the same way.
- `post.md` holds two or three title options, a description with links and chapters if useful, tags and credits.
- A Short follows the TikTok advice.
