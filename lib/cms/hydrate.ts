import 'server-only'
import { sql } from 'drizzle-orm'
import { db } from '@/db/client'
import { notificationFailures } from '@/db/schema'
import { parseForRead, parseProjectSectionForRead } from './parse'
import { collectMediaPaths } from './mediaRefs'
import { getProjectRow } from './getProjectRow'
import { getSetting } from './getSettings'
// blog-system worktree (Phase 5): bake permalink-segment-aware URLs at hydrate
// (server, async) so the SYNCHRONOUS LxPosts renderer — which also runs in the
// client editor canvas — never constructs a segment-aware URL itself.
import { blogIndexUrl, categoryUrl, postUrl, tagUrl } from '@/lib/blog/urls'
import { resolveSegments } from '@/lib/blog/resolveSegments'
import type { PermalinkSegments } from '@/lib/blog/urls'
import { isMissingTable } from '@/lib/db/errors'
// blog-system worktree (Phase 8): the PUBLIC post-visibility gate. Adds the
// scheduling clause (published_at IS NOT NULL AND published_at <= NOW(3)) so a
// post scheduled for the future stays hidden until its time, then auto-appears
// (public pages are force-dynamic → no cron needed). Single source of truth in
// lib/cms/postStatus so the loop, recent teaser, feed, related rail, sitemap and
// detail page can never drift apart.
import { publicPostGateSql } from './postStatus'
import { readingTimeSql } from './readingTime'
import {
  fetchPostsWidgetSlice,
  fetchPostCategorySlugs,
  resolvePostsWidgetSource,
  type HydratedPostCard,
} from './postsWidgetSource'
import type { BlockData } from './block-registry'
import type { BlockKind } from './blockMeta'

// Dedup window for hydrate parse-failure notifications. Without
// this, every public render of a broken page/project inserts a
// fresh notification_failures row — a popular page with a corrupt
// payload generates one INSERT per request, unbounded until the
// Plan 09 sweeper resolves it. The dedup is per-process and held
// for 5 minutes; the sweeper still picks up the first row, and
// repeated occurrences within the window log a debug line instead
// of writing a duplicate. Outside the window the next render emits
// a fresh row so operators see continued breakage.
//
// PM2 cluster mode amplifies the first-burst signal by worker
// count (each worker has its own dedup map). For an N-worker
// deploy a broken section produces up to N concurrent inserts on
// the first burst, then converges. If the alert volume from
// cluster amplification becomes a problem, replace the dedup with
// an idempotent MySQL INSERT keyed on (kind, ref_table, ref_id,
// hour_bucket).
const HYDRATE_NOTIFY_DEDUP_MS = 5 * 60 * 1000
declare global {
  var __cavecmsHydrateNotifyDedup: Map<string, number> | undefined
}
const hydrateNotifyDedup: Map<string, number> =
  globalThis.__cavecmsHydrateNotifyDedup ?? new Map<string, number>()
globalThis.__cavecmsHydrateNotifyDedup = hydrateNotifyDedup

function shouldEmitNotify(key: string): boolean {
  const now = Date.now()
  const last = hydrateNotifyDedup.get(key)
  if (last && now - last < HYDRATE_NOTIFY_DEDUP_MS) return false
  hydrateNotifyDedup.set(key, now)
  // Crude cap: if the dedup map exceeds 10k keys, drop oldest 10%.
  if (hydrateNotifyDedup.size > 10_000) {
    const drop = Math.ceil(hydrateNotifyDedup.size * 0.1)
    let i = 0
    for (const k of hydrateNotifyDedup.keys()) {
      hydrateNotifyDedup.delete(k)
      if (++i >= drop) break
    }
  }
  return true
}

export interface HydratedBlock {
  id: number
  blockKey: string | null
  blockType: string
  position: number
  version: number
  data: BlockData
  // Migration 0011: section/column hierarchy on content_blocks.
  // Legacy rows default kind='widget' parentId=null and continue
  // rendering as top-level loose widgets. Sections + columns introduce
  // the 2-level tree (section → column → widget). Renderers walk the
  // tree by partitioning the flat result on parentId.
  kind: BlockKind
  parentId: number | null
  meta: unknown | null
}

export interface HydratedMedia {
  id: number
  alt_text: string
  variants: Record<string, string> | null
  width: number | null
  height: number | null
}

export interface HydratedProject {
  id: number
  slug: string
  name: string
  tagline: string | null
  hero_image_id: number | null
  og_image_id: number | null
}

// Recent published posts — populated only when the page has an
// lx_posts block. Mirrors the /blog index query (latest published,
// not soft-deleted). Keyed by id; iteration order is published_at DESC.
export interface HydratedPost {
  id: number
  slug: string
  title: string
  excerpt: string | null
  published_at: Date | string | null
  hero_image_id: number | null
  // blog-system worktree (Phase 5): permalink-segment-aware detail URL, baked at
  // hydrate so the synchronous renderer reads it directly. Defaults to
  // /blog/<slug> on a fresh install.
  url: string
}

// One card in a Blog Loop slice. Extends the recent-post shape with the
// hydrate-computed reading time (cheap word-count estimate over the body
// text) so the loop renderer stays a pure synchronous view.
export interface HydratedPostLoopItem {
  id: number
  slug: string
  title: string
  excerpt: string | null
  published_at: Date | string | null
  hero_image_id: number | null
  /** ≈200-wpm reading-time estimate in whole minutes (min 1). Computed at
   *  fetch from the body character length — bounded + cheap, never the full
   *  body text into app memory. */
  reading_minutes: number
  /** Up to 2 categories for the loop-card cross-link pills (#0.592). Batch-
   *  fetched for the WHOLE page slice in ONE query (no N+1) and capped per
   *  card so a post in 20 categories doesn't blow the card layout. Empty when
   *  the post has no categories. `url` is the permalink-segment-aware archive
   *  URL, baked at hydrate (Phase 5). */
  categories: Array<{ slug: string; name: string; url: string }>
  // blog-system worktree (Phase 5): permalink-segment-aware post detail URL,
  // baked at hydrate so the synchronous loop renderer reads it directly.
  url: string
}

/** The settings-authoritative DISPLAY config for the canonical blog index /
 *  archive (the `current` source). Resolved from `blog_settings` at hydrate and
 *  carried on `postsLoop` so the SYNCHRONOUS LxPosts loop renderer reads its
 *  display from HERE — never from `block.data`. This is the FIX-2 decoupling:
 *  hydrate no longer mutates `firstLoopBlock.data` in place, so the inline-edit
 *  drawer reads + saves the RAW stored block values (e.g. pagination:'auto'),
 *  and a later Settings → Blog change still flows through to the index because
 *  the effective display lives on the request-scoped loop context, not baked
 *  into the persisted block.
 *
 *  Field set MIRRORS the WordPress "reading settings" model: Settings → Blog is
 *  the one authoritative place that controls the index/archive layout +
 *  card toggles + pagination. Fields NOT in this set (heading, titleClamp,
 *  animation, carousel knobs, postsPerPage) stay block-controlled — see
 *  resolveLoopDisplay below + the FIX-1 controlled-field set in ZodForm. */
export interface PostsLoopDisplay {
  template: 'grid' | 'cards' | 'list' | 'magazine' | 'carousel'
  columns: 1 | 2 | 3 | 4
  showImage: boolean
  showExcerpt: boolean
  showDate: boolean
  showAuthor: boolean
  showCategory: boolean
  showReadingTime: boolean
  showReadMore: boolean
  readMoreLabel?: string
  excerptClamp: number
  cardStyle: 'flat' | 'soft' | 'elevated'
  spacing: 'tight' | 'comfortable' | 'airy'
  imageAspect: '16:9' | '4:3' | '3:2' | '1:1' | '4:5'
  pagination: 'auto' | 'none' | 'numbered' | 'load-more'
}

// The paginated, filtered slice a loop-mode lx_posts block renders.
// Populated only when the page tree contains a loop-mode lx_posts block;
// the slice is index-ordered (published_at DESC, id DESC), bounded via SQL
// LIMIT/OFFSET, and parameterised. `hasPrev`/`hasNext` drive the accessible
// pager + the rel=prev/next links — a `+1` probe row decides hasNext, so
// there is NO unbounded COUNT(*) and deep archives stay cheap.
export interface HydratedPostsLoop {
  items: HydratedPostLoopItem[]
  page: number
  perPage: number
  hasPrev: boolean
  hasNext: boolean
  // (Slice is fetched via bounded LIMIT/OFFSET with a +1 hasNext probe; see
  // fetchPostsLoopSlice. No COUNT(*), so deep archives stay cheap.)
  /** Base path the pager builds prev/next hrefs from. Defaults to the blog
   *  index (`/blog`); the archive routes set it to the term archive
   *  (`/blog/category/<slug>` etc.) so paging within an archive stays on the
   *  archive instead of bouncing to the plain /blog index. Always a
   *  route-safe path (composed by lib/blog/urls), never user input. */
  basePath?: string
  /** Settings-authoritative display config for the index/archive (FIX 2). The
   *  LxPosts loop renderer reads its template/columns/card-toggles/pagination
   *  from here for the `current` source, leaving `block.data` raw. Always set
   *  when this loop was produced for a `current`-source block; the
   *  load-more route's standalone slices (loadBlogLoopPage) omit it — that path
   *  re-renders only the grid body with toggles the AJAX caller already holds. */
  display?: PostsLoopDisplay
}

export interface HydratedPage {
  blocks: HydratedBlock[]
  media: Map<number, HydratedMedia>
  // Featured projects (projects.featured_order), in featured order —
  // populated only when the page has an lx_featured_projects block.
  // Keyed by id for React keys; iteration order is the featured order.
  projects: Map<number, HydratedProject>
  // Recent posts — populated only when the page has an lx_posts block.
  // Iteration order is published_at DESC (newest first).
  posts: Map<number, HydratedPost>
  // Blog Loop slice — populated only when the page tree has a loop-mode
  // lx_posts block. Undefined on every other page (and for recent-mode-only
  // pages), so existing renders pay nothing.
  postsLoop?: HydratedPostsLoop
  // Posts-widget card lists, keyed by the lx_posts BLOCK id — populated for
  // every SELF-CONTAINED source (latest/category/tag/author/manual/related).
  // The 'current' source uses postsLoop instead (the paginated archive). A
  // page with three posts widgets (e.g. a magazine lead + a category grid +
  // a related rail) gets three independent bounded slices here. Undefined
  // when the page has no self-contained posts widget.
  postCardsByBlock?: Map<number, HydratedPostCard[]>
  // Active theme palette mode (FIX 3) — resolved ONLY when the page has an
  // lx_posts block (so non-blog pages pay no extra setting read). The lx_posts
  // renderer threads it into isSectionSurfaceDark so a posts widget in a no-bg
  // section on a DARK-theme install resolves its text to the light token
  // instead of dark-on-dark. Undefined on pages without a posts widget (and
  // the renderer then treats absent as the light-default, preserving prior
  // behaviour).
  themeMode?: 'light' | 'dark'
}

/** Defensively parse a media row's `variants` JSON cell.
 *
 *  mysql2 returns the column as either a parsed object (when MariaDB
 *  reports JSON type) or a raw string (legacy TEXT column). Either
 *  shape could be corrupt — a manual SQL fixup, a buggy migration, or
 *  even a double-encoded write would otherwise throw SyntaxError from
 *  an unguarded `JSON.parse`, taking the whole public page render down
 *  with a 500. We treat any malformed cell as `null` and log structured
 *  so the operator can spot the corrupt row without losing the render
 *  for every other piece of media on the page. Matches the same
 *  per-block try/catch defensiveness used elsewhere in this file. */
function parseMediaVariants(
  raw: string | Record<string, string> | null,
  mediaId: number,
): Record<string, string> | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, string>
      }
      console.error(
        JSON.stringify({
          level: 'error',
          msg: 'hydrate_media_variants_invalid_shape',
          media_id: mediaId,
        }),
      )
      return null
    } catch (err) {
      console.error(
        JSON.stringify({
          level: 'error',
          msg: 'hydrate_media_variants_invalid_json',
          media_id: mediaId,
          err: err instanceof Error ? err.message : String(err),
        }),
      )
      return null
    }
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw
  }
  return null
}

/**
 * Two-phase fetch for a page render. Single index walk + 2 bulk fetches
 * — no N+1.
 *
 *   Phase 1: SELECT all living blocks for pageId. parseForRead re-runs
 *            the parse boundary so even a tampered DB cell can't slip a
 *            javascript: URI through. Collect media_id / project_id
 *            sets while walking.
 *
 *   Phase 2: Bulk SELECT projects by id. Add their hero_image_id /
 *            og_image_id to the media set.
 *
 *   Phase 3: Bulk SELECT every media row in one round trip. Return as
 *            Map<id, row> so consumers do constant-time lookups.
 */
export async function hydratePage(
  pageId: number,
  // Draft → Publish (migration 0028). The PUBLISHED view (default) is what
  // anonymous visitors read; the DRAFT view is what the inline editor renders
  // so operators preview their pending, unpublished edits.
  //   published: live data/meta/position/parent_id; EXCLUDE draft_state='added'
  //              (not yet published); KEEP 'removed' (still live until publish).
  //   draft:     COALESCE(draft_*, live) per field; EXCLUDE 'removed' (deleted
  //              in the draft); INCLUDE 'added' (created in the draft).
  // Phase 0 is behaviour-neutral: with every row draft_state='live' and draft_*
  // NULL, the two views return byte-identical rows.
  opts: {
    draft?: boolean
    /** 1-based current page for any loop-mode lx_posts block on this page,
     *  parsed from the URL `?page=` by renderCmsPage. Defaults to 1 (the
     *  editor preview + every non-loop caller). A loop block's slice is
     *  fetched for THIS page number; the recent-mode posts Map is
     *  unaffected. */
    loopPage?: number
    /** Archive override: force the first loop-mode lx_posts block's taxonomy
     *  filter to a specific category OR tag slug, REGARDLESS of the block's
     *  own `category`/`tag` data. Used by the /blog/category/<slug> and
     *  /blog/tag/<slug> archive routes, which reuse the operator-styled /blog
     *  page shell but pin the loop to the archive's term. The slug is
     *  SLUG_RE-validated by the route before it reaches here, so it's a safe
     *  parameter for the junction join. When unset, the block's own filter
     *  (usually none on a plain /blog) applies. */
    loopFilter?: { category: string } | { tag: string }
    /** The post being viewed, when this page is a post BODY page
     *  (kind='post_body'). Threaded by app/blog/[slug] so a posts widget
     *  placed INSIDE a post body can resolve `source:'related'` and
     *  `excludeCurrent` relative to the post. Undefined on every page that
     *  isn't a post body — `related` then falls back to plain recency and
     *  `excludeCurrent` is a no-op. */
    currentPostId?: number
  } = {},
): Promise<HydratedPage | null> {
  const draft = opts.draft === true
  // Verify the page exists before fetching blocks — distinguishes
  // "real page with zero blocks" (returns an empty-shaped HydratedPage)
  // from "no such page" (returns null so the route can 404 cleanly).
  const [pageRows] = (await db.execute(sql`
    SELECT id FROM pages WHERE id = ${pageId}
  `)) as unknown as [Array<{ id: number }>]
  if (pageRows.length === 0) return null

  // Tree-aware fetch. Sections/columns/widgets all live in the same
  // table; we pull them ALL in one round-trip ordered by position so
  // the renderer can partition the flat set into the section→column→
  // widget tree client-side. The (parent_id, position) index added in
  // migration 0011 covers the per-parent ORDER BY position sub-scans
  // a future tree-aware query refactor would do, but a single flat
  // SELECT is simpler and faster at v1 scale (10–100 blocks per page).
  const blockQuery = draft
    ? sql`
        SELECT id,
          COALESCE(draft_parent_id, parent_id) AS parent_id,
          kind, block_key, block_type,
          COALESCE(draft_position, position) AS position,
          COALESCE(draft_data, data) AS data,
          COALESCE(draft_meta, meta) AS meta,
          version
        FROM content_blocks
        WHERE page_id = ${pageId} AND deleted_at IS NULL AND draft_state <> 'removed'
        ORDER BY COALESCE(draft_position, position)
      `
    : sql`
        SELECT id, parent_id, kind, block_key, block_type, position, data, meta, version
        FROM content_blocks
        WHERE page_id = ${pageId} AND deleted_at IS NULL AND draft_state <> 'added'
        ORDER BY position
      `
  const [blockRows] = (await db.execute(blockQuery)) as unknown as [
    Array<{
      id: number
      parent_id: number | null
      kind: BlockKind
      block_key: string | null
      block_type: string
      position: number
      data: string
      meta: string | null
      version: number
    }>,
  ]

  const mediaIds = new Set<number>()
  // Per-render batch of notification_failures intents. Collected during
  // the block-parse loop, flushed fire-and-forget after the loop so a
  // page with K broken blocks doesn't pay K × insert latency on TTFB.
  const pendingNotifications: Array<{
    blockId: number
    payload: Record<string, unknown>
  }> = []

  const blocks: HydratedBlock[] = []
  for (const b of blockRows) {
    // mysql2 returns JSON columns as strings via raw SQL. Parse once,
    // re-validate via the read boundary (Zod + sanitize on every field).
    // Per-block try/catch — one malformed row (post-write schema bump,
    // operator INSERT, restore of pre-validation data) must NOT 500 the
    // whole page. Log a structured signal and OMIT the block from the
    // render set; admin tooling can surface this via the audit/error feed.
    let raw: unknown
    try {
      raw = JSON.parse(b.data)
    } catch {
      raw = {}
    }
    // Section + column rows are containers — their `data` column is an
    // empty object placeholder (the content_blocks.data NOT NULL contract
    // is honoured by INSERT-time `'{}'`). They have no block-registry
    // schema; parseForRead would throw `unknown_block_type` and the row
    // would be skipped + a notification_failures row inserted on every
    // render. Container kinds bypass the parse boundary entirely; their
    // settings live in `meta` (parsed below) and they emit no widget HTML.
    let data: BlockData
    if (b.kind !== 'widget') {
      data = {} as BlockData
    } else {
      try {
        data = parseForRead(b.block_type, raw)
      } catch (err) {
        console.error(JSON.stringify({
          level: 'error',
          msg: 'hydrate_block_parse_failed',
          page_id: pageId,
          block_id: b.id,
          block_key: b.block_key,
          block_type: b.block_type,
          err_name: err instanceof Error ? err.name : 'unknown',
        }))
        // Enqueue a durable signal so admin tooling (Plan 09 sweeper /
        // admin error feed) can surface "page rendered missing block X"
        // without having to grep logs. Dedup window prevents one bad
        // row from amplifying a flood of duplicate notification_failures
        // INSERTs under heavy traffic. On insert failure, log fatal —
        // a silent .catch(()=>{}) would hide a broken page from every
        // operator alert path.
        // Collect into a per-render batch — flushed fire-and-forget
        // after the block-parse loop completes. Pre-fix the await
        // blocked the loop per failed row, inflating public-page TTFB
        // by N × insert latency on pages with multiple broken blocks.
        // The render's response is unaffected by these inserts; the
        // structured-error log above already carries the operator
        // signal for live triage.
        if (shouldEmitNotify(`content_blocks:${b.id}`)) {
          pendingNotifications.push({
            blockId: b.id,
            payload: {
              page_id: pageId,
              block_key: b.block_key,
              block_type: b.block_type,
              err_name: err instanceof Error ? err.name : 'unknown',
            },
          })
        }
        continue
      }
    }

    collectMediaPaths(data).forEach((p) => mediaIds.add(p.mediaId))
    // Parse `meta` (per-kind container settings JSON) defensively —
    // same pattern as `data` above. A corrupt meta blob renders as
    // null instead of 500-ing the page.
    let parsedMeta: unknown = null
    if (b.meta !== null && b.meta !== undefined) {
      try {
        parsedMeta = JSON.parse(b.meta)
      } catch {
        parsedMeta = null
      }
    }
    // Section / column meta carries an optional `backgroundImage.media_id`
    // (Elementor-parity cover-image-as-bg feature). Add it to mediaIds
    // so the lookup below fetches the variants — without this, the
    // section renderer's `media.get(id)` returns undefined and the
    // cover image never renders. Same shape for both kinds because
    // both SectionMeta and ColumnMeta carry the field at the same key.
    if (parsedMeta && typeof parsedMeta === 'object') {
      const mm = parsedMeta as Record<string, unknown>
      const addMediaRef = (v: unknown) => {
        if (v && typeof v === 'object') {
          const id = (v as Record<string, unknown>)['media_id']
          if (typeof id === 'number' && Number.isInteger(id) && id > 0) mediaIds.add(id)
        }
      }
      addMediaRef(mm['backgroundImage'])
      // Animated background slideshow (Feature A) — collect every slide's
      // media_id so the renderer can resolve each frame's variant URL.
      // Without this the slideshow resolves to empty and never shows.
      const slides = mm['backgroundSlides']
      if (Array.isArray(slides)) slides.forEach(addMediaRef)
      // Phone versions of the slides, matched by position.
      const phoneSlides = mm['backgroundSlidesMobile']
      if (Array.isArray(phoneSlides)) phoneSlides.forEach(addMediaRef)
      // Background-video poster shares the same media-ref shape.
      addMediaRef(mm['backgroundVideoPoster'])
    }
    blocks.push({
      id: b.id,
      blockKey: b.block_key,
      blockType: b.block_type,
      position: b.position,
      version: b.version,
      data,
      kind: b.kind,
      parentId: b.parent_id,
      meta: parsedMeta,
    })
  }

  // lx_featured_projects auto-renders the projects marked Featured
  // (projects.featured_order), in that order — there is no per-block
  // selection. Fetch them ONLY when such a block is on the page so
  // pages without it pay no extra query. The Map below preserves the
  // featured_order insertion order, which the renderer iterates.
  const hasFeaturedBlock = blocks.some(
    (b) => b.blockType === 'lx_featured_projects',
  )
  const projects = hasFeaturedBlock ? await fetchFeaturedProjectsSafely() : []
  for (const p of projects) {
    if (p.hero_image_id) mediaIds.add(p.hero_image_id)
    if (p.og_image_id) mediaIds.add(p.og_image_id)
  }

  // lx_posts (expanded Posts widget) resolves by SOURCE (see block-registry).
  // After parseForRead the back-compat preprocess has populated `source`:
  //   • current — the paginated blog archive. The FIRST current-source block
  //     owns the ?page= slice (postsLoop); the rest share it. Reads
  //     blog_settings as the authoritative DISPLAY (the WordPress reading-
  //     settings model) when this page is the canonical /blog index.
  //   • latest/category/tag/author/manual/related — SELF-CONTAINED. Each
  //     block gets its own bounded, non-paginated slice in postCardsByBlock,
  //     keyed by block id, so a page can carry several independent widgets
  //     (a magazine lead + a category grid + a related rail) without one
  //     query bleeding into another.
  const postsBlocks = blocks.filter((b) => b.blockType === 'lx_posts')
  const sourceOf = (b: HydratedBlock): BlockData<'lx_posts'>['source'] =>
    (b.data as BlockData<'lx_posts'>).source ?? 'latest'
  const loopBlocks = postsBlocks.filter((b) => sourceOf(b) === 'current')
  const selfContainedBlocks = postsBlocks.filter((b) => sourceOf(b) !== 'current')
  // Resolve the permalink segments ONCE per page when it has any posts widget,
  // then bake segment-aware URLs onto every card so the SYNCHRONOUS LxPosts
  // renderer reads them directly. Cost-free on pages with no posts widget.
  let segments: PermalinkSegments | null = null
  // FIX 3: resolve the active theme mode ONCE, only when the page has a posts
  // widget, so the synchronous lx_posts renderer can pick light-on-dark text
  // in a no-bg section on a dark-theme install. Missing-context-safe (getSetting
  // returns the registry default, mode:'light', when absent/corrupt). Stays
  // undefined on pages with no posts widget — no extra setting read there.
  let themeMode: 'light' | 'dark' | undefined
  if (postsBlocks.length > 0) {
    segments = await resolveSegments()
    themeMode = (await getSetting('theme_palette')).mode
  }

  // ── Self-contained sources: one bounded slice PER block ──────────────────
  let postCardsByBlock: Map<number, HydratedPostCard[]> | undefined
  if (selfContainedBlocks.length > 0) {
    postCardsByBlock = new Map<number, HydratedPostCard[]>()
    // For self-contained sources the per-page widget is operator-authored, so
    // the block's OWN toggles win (unlike the canonical /blog index, which the
    // current-source path drives from blog_settings below). We only need
    // d.showAuthor here to decide whether to pay for the author batch query.
    // related's anchor categories are resolved once (shared by every related
    // block on this page — there is at most a handful).
    let relatedCategorySlugs: string[] | undefined
    const hasRelated = selfContainedBlocks.some((b) => sourceOf(b) === 'related')
    if (hasRelated && typeof opts?.currentPostId === 'number') {
      relatedCategorySlugs = await fetchPostCategorySlugs(opts.currentPostId)
    }
    for (const b of selfContainedBlocks) {
      const d = b.data as BlockData<'lx_posts'>
      const src = resolvePostsWidgetSource(d, opts?.currentPostId, relatedCategorySlugs)
      if (!src) {
        // A source whose operand is missing/invalid (e.g. source:'category'
        // with no slug, or source:'related'/'author' off a post) resolves to
        // an empty card list — the renderer shows its designed empty state.
        postCardsByBlock.set(b.id, [])
        continue
      }
      const withAuthors = d.showAuthor
      const cards = await fetchPostsWidgetSlice({
        segments: segments!,
        source: src,
        limit: d.limit,
        offset: d.offset,
        orderBy: d.orderBy,
        orderDir: d.orderDir,
        excludePostId:
          d.excludeCurrent && typeof opts?.currentPostId === 'number'
            ? opts.currentPostId
            : undefined,
        withAuthors,
      })
      postCardsByBlock.set(b.id, cards)
      for (const c of cards) {
        if (c.hero_image_id) mediaIds.add(c.hero_image_id)
      }
    }
  }

  // `posts` (the legacy recent Map) is no longer populated by the new source
  // model — every self-contained source goes through postCardsByBlock above.
  // Kept as an always-empty Map so the HydratedPage shape + every existing
  // consumer (RenderContext.posts) stays unchanged.
  const posts: HydratedPost[] = []

  // Loop slice. We support ONE loop block per page (the blog-index pattern);
  // if an operator drops several, the FIRST loop block owns the ?page= slice
  // and the rest share it — a deliberate simplification (multiple
  // independently-paginated archives on one URL would need per-block page
  // params, a non-goal). The slice reads blog_settings.postsPerPage when the
  // block leaves postsPerPage unset.
  let postsLoop: HydratedPostsLoop | undefined
  const firstLoopBlock = loopBlocks[0]
  if (firstLoopBlock) {
    const loopData = firstLoopBlock.data as BlockData<'lx_posts'>
    // Phase 6 (blog settings) + Posts-widget #5: `blog_settings` is
    // AUTHORITATIVE for the canonical Blog Loop's DISPLAY (template / columns /
    // card toggles / presets) — the WordPress "Reading settings" model, where
    // one clear place (Settings → Blog) controls how the blog index + archives
    // render. We deliberately do NOT honour a per-block override for the
    // settings-backed fields on the CURRENT source: the lx_posts schema gives
    // them Zod `.default()`s that materialize into EVERY stored block, so there
    // is no reliable "operator left this unset" signal — and a single canonical
    // blog surface doesn't need per-instance display variance.
    //
    // FIX 2: we MUST NOT mutate `firstLoopBlock.data` in place. The inline-edit
    // drawer reads `block.data` as the editor's stored value, so baking the
    // settings-derived effective values there would (a) decouple the block from
    // future Settings → Blog changes the moment the operator saves the drawer
    // (the now-materialized block value would override the setting), and (b)
    // surface the materialized values (e.g. pagination:'numbered') as if the
    // operator had picked them. Instead we resolve the effective DISPLAY config
    // onto the request-scoped `postsLoop.display`; the LxPosts loop renderer
    // reads its display FROM there for the `current` source, leaving
    // `block.data` exactly as stored (raw sentinels like pagination:'auto').
    // `postsPerPage` STAYS block-overridable (it's `.optional()` with no
    // default → a per-block value is a genuine, detectable override; block
    // wins, else the setting). getSetting is missing-context safe (returns the
    // registry default if absent/corrupt).
    const blogSettings = await getSetting('blog_settings')
    const display: PostsLoopDisplay = {
      // `template` is the authoritative index layout (grid/cards/list/magazine);
      // carousel is excluded at the settings schema, so a settings-driven index
      // never becomes a carousel. `layout` (legacy grid|list) is honoured as a
      // fallback only if an old row somehow lacks template (the schema default
      // backfills it, so this is belt-and-suspenders).
      template: blogSettings.template ?? (blogSettings.layout === 'list' ? 'list' : 'grid'),
      columns: blogSettings.columns,
      showImage: true,
      showExcerpt: blogSettings.showExcerpt,
      showDate: blogSettings.showDate,
      showAuthor: blogSettings.showAuthor,
      showCategory: blogSettings.showCategory,
      showReadingTime: blogSettings.showReadingTime,
      showReadMore: blogSettings.showReadMore,
      readMoreLabel: blogSettings.readMoreLabel,
      excerptClamp: blogSettings.excerptClamp,
      cardStyle: blogSettings.cardStyle,
      spacing: blogSettings.spacing,
      imageAspect: blogSettings.imageAspect,
      // Pagination: the settings choice drives the canonical index. A per-block
      // explicit override (numbered/load-more/none) still wins; the block's
      // default sentinel 'auto' resolves to the setting. Same precedence as the
      // pre-FIX-2 behaviour — only the storage site moved (display, not data).
      pagination:
        loopData.pagination && loopData.pagination !== 'auto'
          ? loopData.pagination
          : blogSettings.pagination,
    }
    let perPage = loopData.postsPerPage
    if (typeof perPage !== 'number') {
      perPage = blogSettings.postsPerPage
    }
    // Archive override wins over the block's own filter. The override pins the
    // loop to exactly ONE term (category XOR tag); when present it replaces
    // BOTH of the block's filter fields so a stray block-level filter can't
    // leak through alongside the archive's term.
    const override = opts?.loopFilter
    const filterCategory =
      override && 'category' in override ? override.category : override ? undefined : loopData.category
    const filterTag =
      override && 'tag' in override ? override.tag : override ? undefined : loopData.tag
    // Pager base path: an archive override pins paging to its term archive so
    // ?page=N stays on /<seg>/category/<slug>; a plain index uses /<seg>. Phase
    // 5: ALWAYS set basePath through the segment-aware helpers (including the
    // index case) so a custom segment's pager links are correct — the renderer's
    // literal `/blog` fallback only applies when basePath is somehow absent.
    let basePath: string
    if (override && 'category' in override) {
      basePath = categoryUrl(override.category, 1, segments!)
    } else if (override && 'tag' in override) {
      basePath = tagUrl(override.tag, 1, segments!)
    } else {
      basePath = blogIndexUrl(1, segments!)
    }
    postsLoop = await fetchPostsLoopSlice({
      segments: segments!,
      page: opts?.loopPage ?? 1,
      perPage: Math.min(50, Math.max(1, Math.floor(perPage))),
      category: filterCategory,
      tag: filterTag,
      basePath,
    })
    // FIX 2: carry the settings-authoritative DISPLAY on the loop context so
    // the renderer reads it from here (NOT from the now-unmutated block.data).
    postsLoop.display = display
    for (const p of postsLoop.items) {
      if (p.hero_image_id) mediaIds.add(p.hero_image_id)
    }
  }

  let mediaRows: Array<{ id: number; alt_text: string; variants: Record<string, string> | null; width: number | null; height: number | null }> = []
  if (mediaIds.size) {
    const ids = [...mediaIds]
    const [rows] = (await db.execute(sql`
      SELECT id, alt_text, variants, width, height
      FROM media
      WHERE id IN (${sql.join(ids, sql.raw(','))})
        AND deleted_at IS NULL
    `)) as unknown as [
      Array<{ id: number; alt_text: string; variants: string | Record<string, string> | null; width: number | null; height: number | null }>,
    ]
    mediaRows = rows.map((r) => ({
      ...r,
      variants: parseMediaVariants(r.variants, r.id),
      width: r.width ?? null,
      height: r.height ?? null,
    }))
  }

  // Fire-and-forget the batched notification inserts. The render's
  // response is unaffected by these writes; a fatal log on failure is
  // the operator-facing signal.
  if (pendingNotifications.length > 0) {
    void Promise.allSettled(
      pendingNotifications.map((n) =>
        db
          .insert(notificationFailures)
          .values({
            kind: 'hydrate_block_parse_failed',
            refTable: 'content_blocks',
            refId: n.blockId,
            payload: n.payload,
          })
          .catch((e: unknown) => {
            console.error(
              JSON.stringify({
                level: 'fatal',
                msg: 'hydrate_block_notify_insert_failed',
                page_id: pageId,
                block_id: n.blockId,
                err: e instanceof Error ? e.message : String(e),
              }),
            )
          }),
      ),
    )
  }

  return {
    blocks,
    media: new Map(mediaRows.map((r) => [r.id, r])),
    projects: new Map(projects.map((p) => [p.id, p])),
    posts: new Map(posts.map((p) => [p.id, p])),
    postsLoop,
    postCardsByBlock,
    themeMode,
  }
}

// Max page a loop archive will serve. Bounds the OFFSET so a crafted
// `?page=99999999` can never ask the DB to skip an unbounded number of rows —
// the renderer clamps to this and the pager stops here. 200 pages × 50/page =
// 10k posts deep, far past any real blog archive, and keeps the worst-case
// OFFSET (MAX_LOOP_PAGE × perPage) bounded so a deep `?page=` stays cheap.
export const MAX_LOOP_PAGE = 200

/** Fetches ONE page of published posts (optionally taxonomy-filtered) for a
 *  loop-mode lx_posts block, via bounded OFFSET pagination with a +1 probe.
 *
 *  Ordering is `(published_at DESC, id DESC)` — served by idx_posts_published
 *  (published equality → published_at ordered; id is the InnoDB PK carried in
 *  the secondary-index leaf, so the DESC tiebreak is a backward index scan,
 *  no filesort). We use SQL `LIMIT (perPage + 1) OFFSET (page-1)*perPage`: the
 *  DB discards the skipped rows server-side (only ≤ perPage+1 rows ever cross
 *  into app memory, regardless of how deep `page` is), and the trailing `+1`
 *  probe row tells us whether a NEXT page exists without a separate COUNT(*).
 *  `page` is clamped to [1, MAX_LOOP_PAGE], so the worst-case OFFSET is bounded
 *  (MAX_LOOP_PAGE × perPage); render shows `rows.slice(0, perPage)`.
 *
 *  Public gate: publicPostGateSql('p') — `published = TRUE AND deleted_at IS
 *  NULL AND published_at IS NOT NULL AND published_at <= NOW(3)` (Phase 8 added
 *  the scheduling clause so a future-dated post stays out of the loop until its
 *  time). The taxonomy filter joins post_categories / post_tags by the term's
 *  slug; both `category`
 *  and `tag` are SLUG_RE-validated at the block boundary and bound as
 *  parameters here, so the join is injection-safe. Missing-table-safe (returns
 *  an empty page) like the other post/project fetches. */
async function fetchPostsLoopSlice(args: {
  // blog-system worktree (Phase 5): resolved segments to bake item/category URLs.
  segments: PermalinkSegments
  page: number
  perPage: number
  category?: string
  tag?: string
  basePath?: string
}): Promise<HydratedPostsLoop> {
  const perPage = Math.min(50, Math.max(1, Math.floor(args.perPage)))
  const page = Math.min(MAX_LOOP_PAGE, Math.max(1, Math.floor(args.page)))
  // Bounded OFFSET pagination: skip the (page-1) full pages server-side, fetch
  // this page's rows + one probe row for hasNext. Only ≤ perPage+1 rows ever
  // cross into app memory; the OFFSET is bounded by MAX_LOOP_PAGE × perPage.
  const limit = perPage + 1
  const offset = (page - 1) * perPage

  // reading_minutes is computed in SQL from the body character length so the
  // full body text never crosses into app memory. Single source of truth for
  // the formula + the magic constant: lib/cms/readingTime (F14).
  const readingExpr = readingTimeSql('p')

  // Taxonomy filter — at most one term (a category OR a tag). The junction
  // EXISTS keeps the gate sargable and avoids row duplication a JOIN+DISTINCT
  // would cost.
  let termFilter = sql``
  if (args.category) {
    termFilter = sql`
      AND EXISTS (
        SELECT 1 FROM post_categories pc
        JOIN categories c ON c.id = pc.category_id
        WHERE pc.post_id = p.id AND c.slug = ${args.category}
      )`
  } else if (args.tag) {
    termFilter = sql`
      AND EXISTS (
        SELECT 1 FROM post_tags pt
        JOIN tags t ON t.id = pt.tag_id
        WHERE pt.post_id = p.id AND t.slug = ${args.tag}
      )`
  }

  try {
    const [rows] = (await db.execute(sql`
      SELECT
        p.id, p.slug, p.title, p.excerpt, p.published_at, p.hero_image_id,
        ${readingExpr} AS reading_minutes
      FROM posts p
      WHERE 1 = 1
        ${publicPostGateSql('p')}
        ${termFilter}
      ORDER BY p.published_at DESC, p.id DESC
      LIMIT ${limit} OFFSET ${offset}
    `)) as unknown as [
      Array<{
        id: number
        slug: string
        title: string
        excerpt: string | null
        published_at: Date | string | null
        hero_image_id: number | null
        reading_minutes: number | string | bigint
      }>,
    ]

    // The OFFSET already skipped prior pages server-side, so `rows` holds only
    // THIS page (≤ perPage) plus the optional +1 probe row. Take the first
    // perPage for render; the probe (if present) only signals hasNext.
    const pageRows = rows.slice(0, perPage)

    // Batch-fetch the categories for ALL posts on this page in ONE query
    // (no N+1), ordered by (post, category position) so each card's pills are
    // stable. Capped to 2 per post at render to keep the card tidy. Only runs
    // when the page has posts.
    const catByPost = new Map<number, Array<{ slug: string; name: string; url: string }>>()
    if (pageRows.length > 0) {
      const ids = pageRows.map((r) => r.id)
      const [pcRows] = (await db.execute(sql`
        SELECT pc.post_id, c.slug, c.name
        FROM post_categories pc
        JOIN categories c ON c.id = pc.category_id
        WHERE pc.post_id IN (${sql.join(ids, sql.raw(','))})
        ORDER BY pc.post_id, c.position, c.id
      `)) as unknown as [
        Array<{ post_id: number; slug: string; name: string }>,
      ]
      for (const pc of pcRows) {
        const list = catByPost.get(pc.post_id) ?? []
        // Phase 5: bake the segment-aware archive URL per category.
        list.push({ slug: pc.slug, name: pc.name, url: categoryUrl(pc.slug, 1, args.segments) })
        catByPost.set(pc.post_id, list)
      }
    }

    const items: HydratedPostLoopItem[] = pageRows.map((r) => ({
      id: r.id,
      slug: r.slug,
      title: r.title,
      excerpt: r.excerpt,
      published_at: r.published_at,
      hero_image_id: r.hero_image_id,
      reading_minutes: Math.max(1, Number(r.reading_minutes) || 1),
      // Cap at 2 categories per card so a heavily-categorised post doesn't
      // overflow the card chrome.
      categories: (catByPost.get(r.id) ?? []).slice(0, 2),
      // Phase 5: bake the segment-aware post detail URL (honors structure).
      url: postUrl(r.slug, args.segments, r.published_at),
    }))
    return {
      items,
      page,
      perPage,
      hasPrev: page > 1,
      // A NEXT page exists when the +1 probe row came back — i.e. the DB had
      // more than `perPage` rows past this page's OFFSET.
      hasNext: rows.length > perPage,
      basePath: args.basePath,
    }
  } catch (err) {
    if (isMissingTable(err)) {
      return {
        items: [],
        page,
        perPage,
        hasPrev: page > 1,
        hasNext: false,
        basePath: args.basePath,
      }
    }
    throw err
  }
}

/** Public wrapper for the bounded blog-loop slice — the data source for the
 *  load-more pagination route (#4). Resolves segments + the effective page size
 *  (per-block override, else blog_settings.postsPerPage) and runs the SAME
 *  keyset/OFFSET slice the canonical /blog index renders, so an AJAX-appended
 *  page is byte-identical to a server-rendered one. `category`/`tag` are
 *  SLUG_RE-validated by the route before reaching here. Bounded + missing-table-
 *  safe via fetchPostsLoopSlice. */
export async function loadBlogLoopPage(args: {
  page: number
  perPage?: number
  category?: string
  tag?: string
}): Promise<HydratedPostsLoop> {
  const segments = await resolveSegments()
  let perPage = args.perPage
  if (typeof perPage !== 'number') {
    const blogSettings = await getSetting('blog_settings')
    perPage = blogSettings.postsPerPage
  }
  let basePath: string
  if (args.category) basePath = categoryUrl(args.category, 1, segments)
  else if (args.tag) basePath = tagUrl(args.tag, 1, segments)
  else basePath = blogIndexUrl(1, segments)
  return fetchPostsLoopSlice({
    segments,
    page: args.page,
    perPage: Math.min(50, Math.max(1, Math.floor(perPage))),
    category: args.category,
    tag: args.tag,
    basePath,
  })
}

/** Fetches the Featured projects (projects.featured_order set) in order,
 *  capped at 12 — the data source for the lx_featured_projects grid.
 *  Wrapped in a missing-table feature detect so hydrate stays useful on
 *  installs without the projects schema yet. Any other DB error
 *  propagates — silent fallbacks were masking real outages. */
async function fetchFeaturedProjectsSafely(): Promise<HydratedProject[]> {
  try {
    const [rows] = (await db.execute(sql`
      SELECT id, slug, name, tagline, hero_image_id, og_image_id
      FROM projects
      WHERE featured_order IS NOT NULL
        AND published = TRUE
        AND deleted_at IS NULL
      ORDER BY featured_order
      LIMIT 12
    `)) as unknown as [HydratedProject[]]
    return rows
  } catch (err) {
    if (isMissingTable(err)) return []
    throw err
  }
}

// (fetchRecentPostsSafely removed — the legacy recent-mode teaser path is
//  superseded by the source model: mode:'recent' maps to source:'latest', which
//  resolves through fetchPostsWidgetSlice in lib/cms/postsWidgetSource. The
//  `posts` Map on HydratedPage stays as an always-empty back-compat field.)

// ---- hydrateProject ----

export interface HydratedProjectRow {
  id: number
  slug: string
  name: string
  tagline: string | null
  status: string
  location: string | null
  hero_image_id: number | null
  brochure_pdf_id: number | null
  og_image_id: number | null
  preview_epoch: number
  published: number
  published_at: Date | null
  seo_title: string | null
  seo_description: string | null
  // SEO suite per-entity fields (migration 0032). Optional because some
  // raw reads of this shape predate them; the project route's
  // getProjectRow SELECT now projects them for the metadata + per-page
  // schema wiring. TINYINT(1) surfaces as 0|1; seo_meta is JSON-as-string
  // from MariaDB (parse via lib/seo/seoMeta.ts:parseSeoMeta).
  robots_noindex?: number | null
  robots_nofollow?: number | null
  canonical_url?: string | null
  seo_meta?: unknown
  version: number
}

export interface HydratedProjectSection {
  id: number
  sectionKey: string
  position: number
  version: number
  data: unknown
}

export interface HydratedProjectDetail {
  project: HydratedProjectRow
  sections: HydratedProjectSection[]
  media: Map<number, HydratedMedia>
}

/**
 * Resolves a public project page (or an admin preview). Returns null
 * when:
 *   - the slug doesn't exist, OR
 *   - the project is soft-deleted, OR
 *   - allowUnpublished is false and the project is unpublished.
 *
 * On a hit, fetches all 10 section rows in position order, runs each
 * through parseProjectSectionForRead (per-section try/catch — one bad
 * row never 500s the whole page, parallel to hydratePage's block
 * pattern), then bulk-loads every media_id referenced across the
 * project row + sections in one round trip.
 */
export async function hydrateProject(
  slug: string,
  opts: { allowUnpublished?: boolean } = {},
): Promise<HydratedProjectDetail | null> {
  // Cached row reader — request-scoped via React cache(). Same call
  // inside generateMetadata returns the same row without a second
  // DB hit. See lib/cms/getProjectRow.ts.
  const project = await getProjectRow(slug)
  if (!project) return null
  if (!opts.allowUnpublished && project.published !== 1) return null

  const [sectionRows] = (await db.execute(sql`
    SELECT id, section_key, position, version, data
    FROM project_sections
    WHERE project_id = ${project.id}
    ORDER BY position
  `)) as unknown as [
    Array<{
      id: number
      section_key: string
      position: number
      version: number
      data: string | unknown
    }>,
  ]

  const sections: HydratedProjectSection[] = []
  for (const s of sectionRows) {
    let raw: unknown
    try {
      raw = typeof s.data === 'string' ? JSON.parse(s.data) : s.data
    } catch {
      raw = {}
    }
    let parsed: unknown
    try {
      parsed = parseProjectSectionForRead(s.section_key, raw)
    } catch (err) {
      // Mirror hydratePage's block-parse-failure pattern: log +
      // enqueue a durable signal, skip the section, never 500 the
      // page. Admin error feed (Plan 09 sweeper) surfaces these so an
      // operator can fix the offending payload.
      console.error(
        JSON.stringify({
          level: 'error',
          msg: 'hydrate_project_section_parse_failed',
          project_id: project.id,
          section_id: s.id,
          section_key: s.section_key,
          err_name: err instanceof Error ? err.name : 'unknown',
        }),
      )
      if (shouldEmitNotify(`project_sections:${s.id}`)) {
        await db
          .insert(notificationFailures)
          .values({
            kind: 'hydrate_project_section_parse_failed',
            refTable: 'project_sections',
            refId: s.id,
            payload: {
              project_id: project.id,
              section_key: s.section_key,
              err_name: err instanceof Error ? err.name : 'unknown',
            },
          })
          .catch((e: unknown) => {
            console.error(JSON.stringify({
              level: 'fatal',
              msg: 'hydrate_project_section_notify_insert_failed',
              project_id: project.id,
              section_id: s.id,
              err: e instanceof Error ? e.message : String(e),
            }))
          })
      }
      continue
    }
    sections.push({
      id: s.id,
      sectionKey: s.section_key,
      position: s.position,
      version: s.version,
      data: parsed,
    })
  }

  // Single bulk media fetch: union of every media_id reachable from
  // the project row (hero, brochure pdf, og image) and from any
  // section payload (collectMediaPaths walks recursively).
  const mediaIds = new Set<number>()
  if (project.hero_image_id) mediaIds.add(project.hero_image_id)
  if (project.brochure_pdf_id) mediaIds.add(project.brochure_pdf_id)
  if (project.og_image_id) mediaIds.add(project.og_image_id)
  for (const s of sections) {
    collectMediaPaths(s.data).forEach((p) => mediaIds.add(p.mediaId))
  }

  let mediaRows: Array<{
    id: number
    alt_text: string
    variants: Record<string, string> | null
    width: number | null
    height: number | null
  }> = []
  if (mediaIds.size > 0) {
    const ids = [...mediaIds]
    const [rows] = (await db.execute(sql`
      SELECT id, alt_text, variants, width, height
      FROM media
      WHERE id IN (${sql.join(ids, sql.raw(','))})
        AND deleted_at IS NULL
    `)) as unknown as [
      Array<{
        id: number
        alt_text: string
        variants: string | Record<string, string> | null
        width: number | null
        height: number | null
      }>,
    ]
    mediaRows = rows.map((r) => ({
      ...r,
      variants: parseMediaVariants(r.variants, r.id),
      width: r.width ?? null,
      height: r.height ?? null,
    }))
  }

  return {
    project,
    sections,
    media: new Map(mediaRows.map((r) => [r.id, r])),
  }
}
