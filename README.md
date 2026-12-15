# erisa — Undangan Akad Nikah Erisa & Adi

A single-page digital wedding invitation built with **Jekyll** for **GitHub Pages**. It has a blue floral-and-butterfly theme.

Sections: Cover (personal guest name) → QS. Ar-Rum: 21 → Kedua Mempelai → Waktu & Tempat (Akad Nikah + map) → Countdown → Our Moments → Wedding Gift → Album Tamu → Kartu Ucapan (Firebase) → Terima Kasih. Guests can also share photos with filters and frames at `/album/` (see [Album Tamu](#album-tamu-guest-photos-with-filters-and-frames)). Background music plays once the invitation is opened.

## Personal guest link

Each invited guest gets a link with their phone number, made by the [guest list](#guest-list-tab-tamu) on the admin page:

```
https://erisa.ayadiyulianto.my.id/?to=6281234567890
```

The cover looks the number up and shows the guest's name. If the number isn't on the list, or there's no connection, it shows "Tamu Undangan".

A name works too, with no guest list needed (use `+` or `%20` for spaces, `%26` for `&`):

```
https://erisa.ayadiyulianto.my.id/?to=Bapak+Budi+%26+Keluarga
```

`?kepada=` does the same as `?to=`.

## Editing content

| What | Where |
| --- | --- |
| Names, parents, Instagram, ayat, event, gifts, thank-you text | [`_data/wedding.yml`](_data/wedding.yml) |
| WhatsApp invitation message | `invite.message` in [`_data/wedding.yml`](_data/wedding.yml); keep `{nama}` and `{link}` |
| Couple photos | `assets/img/groom.*`, `assets/img/bride.*` (update `photo:` in the data file) |
| Gallery photos | put files in `assets/img/gallery/` and list them under `gallery:`. Our Moments shows the first 5, and a **Show More** button reveals the rest (change `visible` in `_includes/gallery.html`) |
| Event time | `time_text`, `start`, `end` in `event:` (the countdown and Google Calendar use `start`/`end`) |
| Link-preview image | replace `assets/img/og.png` with another PNG of 1200×630 px, ideally under 300 KB (WhatsApp doesn't show SVG). The names, date and venue are drawn into the picture, so redo it if they change |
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
   ```
   If you created a **named** database (for example `erisa-ayadiyulianto-my-id`), put its ID in `database`. Publish the rules on that same database.
   The collection names are set separately, under `wishes:`, `guests:` and `album:`, and must match the rules.
   These web keys are meant to be public. The security rules are what protect the data: anyone can read wishes and add new ones with a name of up to 50 characters and a message of up to 500, and only admins can delete them (see [Admin](#admin-admin)).
5. To delete inappropriate wishes, use the [admin page](#admin-admin) or the Firebase Console (Firestore → `wishes`).

Until it's configured, the section shows "belum dikonfigurasi" and the rest of the site works normally.

## Album Tamu (guest photos with filters and frames)

`/album/` is a camera page for guests. They open it from a QR code at the venue or from the **Album Tamu** button in the invitation. Each guest types their name once, takes a photo or picks one from the gallery, and chooses a filter and a frame. The photo then goes to a shared album that everyone can see right away. `/album/tayang/` is a full-screen slideshow for a TV or projector. New photos jump to the front, and a QR code sits in the corner.

The **Album Tamu** section of the invitation shows the 6 newest photos (one small Firestore read, made only when a guest scrolls near it). Until the first photo is shared, or if Firebase can't be reached, it shows the sample pictures `assets/img/album-sample-1..3.jpg`, marked *Contoh*.

How it works: everything runs in the guest's browser on a `<canvas>`. The photo is cropped to 3:4 or 4:3, the filter is applied pixel by pixel, the frame and caption are drawn, and the result is saved as a JPEG of about 0.2–1 MB plus a small thumbnail. The files go to **Firebase Storage**, and the list of photos is kept in **Firestore** (collection `album`). Guests sign in anonymously behind the scenes, so the rules can tie each file to the phone that uploaded it.

### Setup (once, in the Firebase Console of the same project)

1. **Upgrade to Blaze** (pay as you go). Since 2024, Cloud Storage for Firebase needs this plan. One wedding's worth of photos usually stays inside the free allowance (5 GB stored), but set **a budget alert** anyway (Google Cloud Console, then Billing, then Budgets & alerts, for example US$1).
2. **Build → Storage → Get started**. Pick location `US-CENTRAL1`, `US-EAST1` or `US-WEST1`: only those regions get the free allowance. Other regions are billed from the first byte, though still cheaply.
3. **Storage → Rules**: paste [`storage.rules`](storage.rules), then **Publish**.
4. **Build → Authentication → Get started → Sign-in method → Anonymous → Enable**.
5. **Firestore → Rules** (on the `erisa-ayadiyulianto-my-id` database): paste the updated [`firestore.rules`](firestore.rules), which now has an `album` block next to `wishes`, then **Publish**.
6. Check that `storageBucket` in `_config.yml` matches the bucket shown on the Storage page.

The rules let anyone view photos. A signed-in guest can add JPEGs under 3 MB, only in their own folder `album/<uid>/`, and can never overwrite or delete anything. Only admins can delete (see [Admin](#admin-admin)). Firestore entries must link to the guest's own folder. You can run the rule tests locally with the Firebase emulators.

### Settings (`_config.yml` → `album:`)

| Key | Meaning |
| --- | --- |
| `collection` | Firestore collection (keep `album` unless you also change the rules) |
| `max_per_guest` | Soft limit per phone, counted in the browser (default 30) |
| `caption`, `caption_sub` | Text printed on the frames ("Erisa & Adi", "05 · 02 · 2027") |
| `open`, `close` | When guests can take and send photos (ISO time with `+07:00`). Before `open` the page says when the camera opens; after `close` it says the album is closed. The gallery is always visible. This check runs in the browser using the phone's clock, so it is a courtesy guard, not a security rule. To test before the day, temporarily set `open` to a past date. |

Filters and frames are listed at the top of [`assets/js/album-image.js`](assets/js/album-image.js). The frame artwork is in [`_includes/frames/`](_includes/frames/). Each frame is SVG built from the invitation's own flowers and butterflies, and is rendered as a portrait (`-p`, 1440×1920) and a landscape (`-l`, 1920×1440) version in `assets/img/frames/`.

### During and after the event

- **QR code**: [`assets/img/qr-album.svg`](assets/img/qr-album.svg) points to `https://erisa.ayadiyulianto.my.id/album/`. Print it for the tables. It's also shown on the slideshow.
- **Slideshow**: open `/album/tayang/` on the venue laptop or TV and click **Layar penuh**. It keeps the screen awake while it's open.
- **Remove a photo**: on the [admin page](#admin-admin), which deletes the entry and both files. It disappears from the gallery and the slideshow right away. By hand in the Firebase Console, delete its document in Firestore → `album` and both files in Storage under `album/<uid>/` (`<id>.jpg` and `<id>_t.jpg`).
- **Download everything**: in Storage, open each folder and download from there. Or with the Google Cloud CLI:
  ```bash
  gcloud storage cp -r gs://erisa-ayadiyulianto-my-id/album ./album-tamu
  ```
  The bucket is the `storageBucket` in `_config.yml`. Thumbnails end in `_t.jpg`, so you can skip them.

The camera needs HTTPS, which GitHub Pages provides, or `localhost`. If a phone blocks the camera, the page offers **Buka Kamera HP** (the phone's own camera app) and **Galeri** instead.

## Admin (`/admin/`)

A private page for moderating and for the [guest list](#guest-list-tab-tamu). Log in with email and password to see **every** wish and album photo, search by name, open full-size photos, and delete one at a time or several at once. It isn't linked from the site and asks search engines not to index it.

Being logged in is not enough to delete or to open the guest list: the rules only allow it for the admin UIDs written in them.

1. **Authentication → Sign-in method → Email/Password → Enable**. Leave "Email link" off.
2. **Authentication → Users → Add user**: your email and a strong password.
3. Open `/admin/` and log in. The page shows your **UID**; tap **salin** to copy it.
4. Replace `GANTI_DENGAN_UID_ADMIN` with that UID in **both** [`firestore.rules`](firestore.rules) and [`storage.rules`](storage.rules). For several admins, list them: `['uid1', 'uid2']`.
5. Publish both rules again (Firestore → Rules on the `erisa-ayadiyulianto-my-id` database, and Storage → Rules), then reload `/admin/`.

Until step 5, deleting shows "Akun ini belum terdaftar sebagai admin". A photo is deleted files first (full size and thumbnail), then its entry, so nothing is left behind in Storage.

### Guest list (tab Tamu)

Needs the `guests` block of [`firestore.rules`](firestore.rules) published, with your admin UID filled in (steps 4 and 5 above).

- **Unduh template**: an Excel file with an empty sheet **Tamu** to fill in and a sheet **Contoh** with examples. Contoh is never imported.
- **Unggah Excel**: accepts `.xlsx`, `.xls` and `.csv`. Other layouts work too, as long as a header row names the columns (Nama, and HP / WA / Telepon / Nomor). You see how many guests are new, updated or skipped, and why, before anything is saved. Uploading the same file again is safe: guests are matched by number and keep their "sent" mark.
- **Tambah**: one guest at a time. Entering a number that's already listed changes the name.
- **Kirim WA**: opens the guest's WhatsApp chat with the message and link filled in; you still press send. The guest is then marked "WA dikirim". WhatsApp doesn't report whether the message was sent, so use **batalkan tanda** if you didn't send it. **Belum dikirim** shows who is left.

Numbers are stored as `62…`. `0812…`, `+62 812-…`, `62812…` and `812…` are the same number. Foreign numbers need a `+` or their country code.

**Privacy**: only admins can see the whole list. Anyone who knows an invited number can look up the name stored for it, because that's how the link works, and a forwarded link shows that guest's number. Never commit a guest file to this repo, since the repo is public.

The template is [`assets/files/template-tamu.xlsx`](assets/files/template-tamu.xlsx). Files are read in the browser with [SheetJS](https://sheetjs.com) 0.20.3 (Apache 2.0), kept in `assets/js/lib/`.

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
