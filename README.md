# Memories Relived

[memoriesrelived.net](https://memoriesrelived.net/)

**What can a surface remember after we leave?**

*Memories Relived* is a participatory archive of everyday life told through the marks left on objects and places. On one patch of wet concrete, two people carved their names and a date. A pigeon walked across it. The footprints and the inscription hardened side by side, though only one was meant to be read.

<a href="docs/hurry-pigeon.png"><img src="docs/hurry-pigeon.png" width="440" alt="Hurry Pigeon, an annotated point cloud showing pigeon footprints beside names carved into a sidewalk"></a>

For people who move often, keeping an object can be harder than keeping the memory attached to it. A sofa may have to stay behind when a lease ends. The scratches in its leather can still bring back the way a cat used to stretch.

Each contribution begins with a phone photograph. The archive reconstructs the visible surface as a cloud of colored points. Move around it and the image comes apart where the camera could see no further. An annotation pins a story to the very spot that prompted it. The scan records the shape of a scratch. The person who lived with it can tell you why it matters.

---

<details>
<summary><strong>How the archive works</strong></summary>

The browser uses Next.js, React Three Fiber and Three.js to draw point clouds and their annotations. Mapbox GL JS draws the geographic view.

1. [The upload handler](src/app/api/generate/route.ts) reads available GPS metadata and sends a photograph to the [SHARP service on Modal](modal_backend/mlsharp_app.py). An optional vision model suggests a title and description.
2. The server stores the image and full PLY in Vercel Blob alongside smaller samples for individual and collective viewing. These are single-image estimates. Hidden surfaces and physical dimensions remain uncertain.
3. Confirmation saves the record in Neon Postgres. Each trace has a position in the object's coordinate system, a label and a description. The [three example objects](src/data/memories.json) include hand-placed traces.

**Before contributing** — Use a photograph you can share. Processing and public file storage begin before confirmation. Originals can contain location data. The visibility setting does not restrict access to the stored files or the archive API.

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

Run `npm run build` to check the production build. Keep service credentials out of version control.

</details>

---

[**Yuhang Qiu**](https://yuhangqiu.net/) · 2026 · [Columbia GSAPP Project Archive](https://gsapp-cdp.github.io/archive/projects/2026/memories-relived/)<br>
MS in Computational Design Practices, Columbia University GSAPP<br>
Advisor · Chris Woebken
