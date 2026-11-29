# erisa — Undangan Akad Nikah Adi & Erisa

A single-page digital wedding invitation built with **Jekyll** for **GitHub Pages**. It has a blue floral-and-butterfly theme.

Sections: Cover (personal guest name) → QS. Ar-Rum: 21 → Kedua Mempelai → Waktu & Tempat (Akad Nikah + map) → Countdown → Our Moments → Wedding Gift → Kartu Ucapan (Firebase) → Terima Kasih. Background music plays once the invitation is opened.

## Personal guest link

Add `?to=` with the guest's name (use `+` or `%20` for spaces, `%26` for `&`):

```
https://erisa.ayadiyulianto.my.id/?to=Bapak+Budi+%26+Keluarga
```

`?kepada=` works as well. With no parameter, the cover shows "Tamu Undangan".

## Editing content

| What | Where |
| --- | --- |
| Names, parents, Instagram, ayat, event, gifts, thank-you text | [`_data/wedding.yml`](_data/wedding.yml) |
| Couple photos | `assets/img/groom.*`, `assets/img/bride.*` (update `photo:` in the data file) |
| Gallery photos | put files in `assets/img/gallery/` and list them under `gallery:` |
| Event time | `time_text`, `start`, `end` in `event:` (the countdown and Google Calendar use `start`/`end`) |
| Link-preview image | replace `assets/img/og.svg` with a JPG/PNG (WhatsApp doesn't show SVG) and update `_layouts/default.html` |
| Colours / fonts | variables at the top of [`assets/css/main.scss`](assets/css/main.scss) |

Gift accounts, the gift address and all photos are **placeholders**. Replace them before sharing.

## Kartu Ucapan (Firebase Firestore)

1. Go to <https://console.firebase.google.com>, then **Add project**. Google Analytics isn't needed.
2. **Build → Firestore Database → Create database**. Choose production mode and a region such as `asia-southeast2` (Jakarta).
3. **Rules** tab: paste the contents of [`firestore.rules`](firestore.rules), then click **Publish**.
4. **Project settings → Your apps → Web (`</>`)**: register an app and copy its config values into `_config.yml`:
   ```yaml
   firebase:
     apiKey: "..."
     authDomain: "your-project.firebaseapp.com"
     projectId: "your-project"
     appId: "1:...:web:..."
     database: ""        # Firestore database ID; "" = (default)
     collection: "wishes"
   ```
   If you created a **named** database (for example `erisa-ayadiyulianto-my-id`), put its ID in `database`. Publish the rules on that same database.
   These web keys are meant to be public. The security rules are what protect the data: anyone can read wishes and add new ones with a name of up to 50 characters and a message of up to 500, and nobody can edit or delete them from the site.
5. To delete inappropriate wishes, use the Firebase Console (Firestore → `wishes`).

Until it's configured, the section shows "belum dikonfigurasi" and the rest of the site works normally.

## Music

The default track is **"Gymnopédie No. 1"**, composed by Erik Satie and performed by Kevin MacLeod ([incompetech.com](https://incompetech.com)). It is licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), and the footer shows the credit.

To use another song, put the MP3 in `assets/audio/` and update `music.file` and `music.credit` in `_config.yml`. Only use audio you have the right to publish. Copyrighted songs such as Joe Hisaishi's should not be committed to a public repo.

Browsers block autoplay, so the music starts when the guest taps **Buka Undangan**.

## Run locally

```bash
bundle install
bundle exec jekyll serve
# open http://localhost:4000/?to=Nama+Tamu
```

## Publish on GitHub Pages

1. Push this repo to GitHub as `erisa`.
2. **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Each push to `main` runs [`.github/workflows/pages.yml`](.github/workflows/pages.yml), which builds the site with Jekyll 4 and deploys it.
4. Custom subdomain `erisa.ayadiyulianto.my.id`:
   - DNS: add a `CNAME` record named `erisa` pointing to `ayadiyulianto.github.io` (no `/erisa`).
   - GitHub: in **Settings → Pages → Custom domain**, enter `erisa.ayadiyulianto.my.id` and save. Once the DNS check passes, tick **Enforce HTTPS**.
   - `_config.yml` keeps `baseurl: ""` because the site is served at the root of the subdomain.
