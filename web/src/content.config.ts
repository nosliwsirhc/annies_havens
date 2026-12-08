import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { glob } from 'astro/loaders';

// News posts live as Markdown in src/content/news/. Adding a post = adding a file.
const news = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/news' }),
  schema: ({ image }) => z.object({
    title: z.string(),
    description: z.string(),
    date: z.coerce.date(),
    author: z.string().default("Annie's Havens"),
    youtube: z.string().optional(), // YouTube video id
    // Optional hero image, relative to the article, e.g.
    // "../../assets/images/special-needs-group.jpg". Astro checks it exists
    // and makes the sizes and formats.
    image: image().optional(),
    imageAlt: z.string().optional(),
    // Short kicker shown above the headline (defaults to "News").
    kicker: z.string().default('News'),
  }),
});

export const collections = { news };
