# Memories Relived

**What can a surface remember after we leave?**

[Explore the project](https://memoriesrelived.net/) · [Columbia GSAPP Project Archive](https://gsapp-cdp.github.io/archive/projects/2026/memories-relived/) · [Yuhang Qiu](https://yuhangqiu.net/)

<p>
  <img src="public/thumbnails/concrete-surface.jpg" width="32.6%" alt="A fragment of sidewalk reconstructed as a point cloud">
  <img src="public/thumbnails/indoor-sofa.jpg" width="32.6%" alt="A worn leather sofa suspended against a dark field">
  <img src="public/thumbnails/gsapp-making.jpg" width="32.6%" alt="A point cloud of a work surface at GSAPP">
</p>

On one slab of concrete, two people carved their names and a date. A pigeon walked across it while it was still wet. The two inscriptions have lasted side by side, though only one was meant to be read.

*Memories Relived* is a participatory archive of the marks left by everyday life. For someone who moves often, the sofa may have to stay behind. The scratches in its leather can still call up the particular way a cat used to stretch.

The project begins with a phone photograph. A reconstruction turns the visible surface into a field of colored points. Move around it and the image comes apart at the edges, where the camera could see no further. A short account can be pinned to the precise patch of material that prompted it. The image records a mark. The person who lived with it can tell us why it matters.

## Three ways into the archive

**Garden** brings fragments from different places into one space. Orbit the collection, move two objects next to one another, or open a single object to follow its annotations.

**Grid** keeps the photographs, titles and contributors together. Choose **Save Memory** to contribute a photograph, inspect the reconstruction and give it a name.

**Spatial** returns each geotagged photograph to the place where it was taken. A single location can hold several accounts.

## About the work

[**Yuhang Qiu**](https://yuhangqiu.net/) · 2026<br>
MS in Computational Design Practices, Columbia University GSAPP<br>
Advisor · Chris Woebken

The [project essay and bibliography](https://gsapp-cdp.github.io/archive/projects/2026/memories-relived/) situate the work between material culture, spatial documentation and interactive installation.

---

<details>
<summary><strong>How the archive works</strong></summary>

The browser uses Next.js, React Three Fiber and Three.js to draw point clouds and their annotations. Mapbox GL JS draws the geographic view.

1. [The upload handler](src/app/api/generate/route.ts) reads available GPS metadata and sends a photograph to the [SHARP service on Modal](modal_backend/mlsharp_app.py). An optional vision model suggests a title and description.
2. The server stores the image and full PLY in Vercel Blob alongside smaller samples for individual and collective viewing. These are single-image estimates. Hidden surfaces and physical dimensions remain uncertain.
3. Confirmation saves the record in Neon Postgres. Each trace has a position in the object's coordinate system, a label and a description. The [three example objects](src/data/memories.json) include hand-placed traces.

**Before contributing** — Use a photograph you can share. Processing and public file storage begin before confirmation. Originals can contain location data. The visibility setting controls display in Garden and does not restrict access to the stored files or the archive API.

</details>

<details>
<summary><strong>Run locally</strong></summary>

Use Node.js 22, npm and a development Neon database. Install dependencies with `npm ci`. Put the database connection string in `.env.local` as `DATABASE_URL`.

To try the three bundled objects, run the seed script against an empty development database. Running it again replaces the example records and their traces.

```sh
npx tsx src/db/seed.ts
npm run dev
```

Open [localhost:3000](http://localhost:3000). The seed records have no GPS coordinates. Spatial fills in as geotagged photographs are added.

| Variable | Used for |
| --- | --- |
| `DATABASE_URL` | Reading and writing memories and traces |
| `NEXT_PUBLIC_MAPBOX_TOKEN` | Your public Mapbox token for the basemap |
| `BLOB_READ_WRITE_TOKEN` | Storing uploads and reading original photographs |
| `MODAL_MLSHARP_ENDPOINT_URL` | The deployed reconstruction endpoint for new contributions |
| `OPENAI_API_KEY` | Optional title and description suggestions |

To check the application locally, run `node --import tsx --test tests/*.test.ts` and `npm run build`. Keep service credentials out of version control.

</details>
