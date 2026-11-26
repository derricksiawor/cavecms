import { notFound, permanentRedirect } from 'next/navigation'
import { cookies } from 'next/headers'
import { sql } from 'drizzle-orm'
import { db } from '@/db/client'
import { hydratePage } from '@/lib/cms/hydrate'
import { hydrateProject } from '@/lib/cms/hydrate'
import type { HydratedProjectRow } from '@/lib/cms/hydrate'
import type { JsonLdObject } from '@/lib/seo/schema/builders'
import { getProjectRow } from '@/lib/cms/getProjectRow'
import { verifyPreviewJwt } from '@/lib/auth/jwt'
import { renderSection } from '@/components/project-sections'
import { SummarySection } from '@/components/project-sections/Summary/render'
import { FactsStripSection } from '@/components/project-sections/FactsStrip/render'
import { SimilarProjectsRailSection } from '@/components/project-sections/SimilarProjectsRail/render'
import { StickyHeader } from '@/components/project-sections/StickyHeader/render'
import { WhatsAppBubble } from '@/components/project-sections/WhatsAppBubble/render'
import type {
  HeroData,
  PricingData,
} from '@/components/project-sections/_shared/types'
import { residenceLd } from '@/lib/seo/jsonLd'
import { getSiteOrigin } from '@/lib/cms/getSiteOrigin'
import { resolveMetadata } from '@/lib/seo/resolve'
import { safeJsonForScript } from '@/lib/seo/escape'
import { extraSchemaForEntity } from '@/lib/seo/schema/forPage'
import { parseSeoMeta, schemaDefaultsFromSetting } from '@/lib/seo/seoMeta'
import { ensurePublicPreCsrf } from '@/lib/auth/preCsrfForPublic'
import { getSession, resolveEditableMode } from '@/lib/auth/getSession'
import { getSetting } from '@/lib/cms/getSettings'
import { EditableMain } from '@/components/inline-edit/EditableMain'
import { mintPublicPreCsrfForBlocks } from '@/app/_shared/cmsPage'
// blog-system worktree (Phase 5): resolve the configured projects segment once
// per request and thread into canonical / slug-redirect / JSON-LD URLs.
import { resolveSegments } from '@/lib/blog/resolveSegments'
import { projectUrl } from '@/lib/blog/urls'

// Layout already forces dynamic via headers(); declaring here is
// belt-and-braces and documents intent.
export const dynamic = 'force-dynamic'

type Params = Promise<{ slug: string }>
type SearchParams = Promise<{ preview?: string }>

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Params
  searchParams: SearchParams
}) {
  const { slug } = await params
  const sp = await searchParams

  // Shared cached read — getProjectRow is wrapped in React's
  // cache(), so when the page body's hydrateProject calls it later
  // in the same request the row is already memoised.
  const p = await getProjectRow(slug)
  // Phase 5: canonical honors the configured projects segment.
  const segments = await resolveSegments()
  const meta = parseSeoMeta(p?.seo_meta)
  const base = await resolveMetadata({
    title: p?.seo_title ?? null,
    description: p?.seo_description ?? null,
    fallbackTitle: p?.name ?? 'Project',
    fallbackDescription: p?.tagline ?? undefined,
    // blog-system: canonical reflects the operator-configured projects segment.
    canonicalPath: projectUrl(slug, segments),
    contentType: 'project',
    templateVars: { title: p?.name ?? undefined, excerpt: p?.tagline ?? undefined },
    noindex: !!p?.robots_noindex,
    nofollow: !!p?.robots_nofollow,
    canonicalOverride: p?.canonical_url,
    ogTitle: meta.ogTitle,
    ogDescription: meta.ogDescription,
    twitterTitle: meta.twitterTitle,
    twitterDescription: meta.twitterDescription,
  })
  if (sp.preview) {
    // Preview ALWAYS wins as noindex,nofollow — admin QA against an
    // unpublished row must never be indexed, regardless of the row's
    // own per-entity robots flags resolved above.
    return { ...base, robots: { index: false, follow: false } }
  }
  return base
}

// /projects/[slug] — CMS-FIRST rendering.
//
// Resolution order:
//   1. Verify the project exists (slug → projects row).
//   2. If a `pages` row exists at the same slug AND is published →
//      render that block tree via EditableMain. This is the
//      preferred path; project_sections is being phased out.
//   3. Else fall back to the legacy project_sections render. This
//      branch survives only until each project gets its own block
//      tree migrated through /admin/pages.
//
// In all cases the page is wrapped with the project-context chrome
// (StickyHeader + WhatsAppBubble pinned by client; SimilarProjects
// rail at the bottom) so the navigation experience stays consistent
// across CMS-rendered and legacy-rendered projects.
export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Params
  searchParams: SearchParams
}) {
  const { slug } = await params
  const sp = await searchParams

  // Phase 5: resolve the configured projects segment once for this render —
  // threaded into the slug-redirect target + the Residence JSON-LD url below.
  const segments = await resolveSegments()

  // ─── Session + edit mode (resolved first) ─────────────────────
  // Resolved BEFORE the project lookup so an admin in edit mode can
  // resolve + edit an UNPUBLISHED project (a new draft, or a project
  // being prepared for launch) without a preview token — public
  // visitors still 404 on an unpublished project. Also gates the page
  // lookup below (draft / dark-launch block tree reachable for editors).
  let session: Awaited<ReturnType<typeof getSession>> = null
  try {
    session = await getSession()
  } catch (e) {
    console.error(
      JSON.stringify({
        level: 'error',
        msg: 'project_cms_page_session_resolve_failed',
        slug,
        err_name: e instanceof Error ? e.name : 'unknown',
      }),
    )
  }
  const c = await cookies()
  const editable = resolveEditableMode(session, c, sp)

  // ─── Project lookup (always) ──────────────────────────────────
  // The project row drives SEO, the sticky header, the WhatsApp
  // bubble's CTA copy, and the SimilarProjects rail's exclusion
  // filter — so we resolve it FIRST regardless of which render
  // branch wins. Editors (edit mode on) may resolve an unpublished
  // project so they can build its page before publishing; everyone
  // else is published-only.
  let hydratedProject = await hydrateProject(slug, { allowUnpublished: editable })
  let previewMode = false

  if (!hydratedProject) {
    // Renamed-project fallback. permanentRedirect throws NEXT_REDIRECT
    // which the runtime surfaces as HTTP 308.
    const [redirRows] = (await db.execute(sql`
      SELECT new_slug FROM slug_redirects
      WHERE resource_type = 'project' AND old_slug = ${slug}
    `)) as unknown as [Array<{ new_slug: string }>]
    if (redirRows[0]) permanentRedirect(projectUrl(redirRows[0].new_slug, segments))

    // Preview-token branch — admin QA against unpublished rows.
    if (sp.preview) {
      const unpublished = await hydrateProject(slug, { allowUnpublished: true })
      if (!unpublished) notFound()
      try {
        await verifyPreviewJwt(sp.preview, {
          type: 'project',
          id: unpublished.project.id,
          epoch: unpublished.project.preview_epoch,
        })
      } catch {
        notFound()
      }
      hydratedProject = unpublished
      previewMode = true
    } else {
      notFound()
    }
  }

  // ─── CMS page lookup (preferred render path) ──────────────────
  // A `pages` row matching the project slug is the canonical render —
  // the project_sections path below is dead for this project.
  // published=1 is required for PUBLIC visitors; editors (edit mode) and
  // preview get the row regardless so the draft / dark-launch block tree
  // is reachable + editable. (A public visitor never reaches here for an
  // unpublished PROJECT — that 404s above unless a preview token was
  // presented, so this only ever serves an unpublished page row to an
  // admin/preview.)
  const allowUnpublishedPage = editable || previewMode
  const [pageRows] = (await db.execute(sql`
    SELECT id, version FROM pages
    WHERE slug = ${slug}
      AND deleted_at IS NULL
      AND is_home = 0
      ${allowUnpublishedPage ? sql`` : sql`AND published = 1`}
    LIMIT 1
  `)) as unknown as [Array<{ id: number; version: number }>]
  const pageRow = pageRows[0]

  // Contact info for the WhatsApp click-to-chat bubble.
  const contactInfo = await getSetting('contact_info')
  const extras = await getSetting('project_pages')

  if (pageRow) {
    // CMS block-tree render. Same wiring as renderCmsPage in
    // app/_shared/cmsPage.tsx but inlined here because (a) we already
    // have the project resolved for chrome, (b) we want the
    // SimilarProjects rail rendered AFTER the EditableMain shell,
    // and (c) the bare slug union in cmsPage.tsx doesn't include
    // arbitrary project slugs.
    // `draft: editable` so an editor in edit mode renders the DRAFT tree
    // (COALESCE(draft_*, live), includes draft-added, excludes draft-removed)
    // — matching every other render path (home / cms-render / cmsPage).
    // Without it, editors saw the PUBLISHED tree while editing and the inline
    // drawer computed optimistic-lock deltas against the wrong base.
    const hydratedPage = await hydratePage(pageRow.id, { draft: editable })
    if (!hydratedPage) notFound()
    const { blocks, media, projects, posts, postsLoop, postCardsByBlock, themeMode } = hydratedPage
    const csrf = await mintPublicPreCsrfForBlocks(blocks, slug)

    // JSON-LD still uses the project's structured-data shape — the
    // pages-CMS render doesn't change what THIS URL represents.
    const heroVariants = hydratedProject.project.hero_image_id
      ? hydratedProject.media.get(hydratedProject.project.hero_image_id)
          ?.variants
      : null
    // Pricing for the residence JSON-LD + FactsStrip reads from the
    // migrated `lx_pricing` BLOCK — the editable source of truth on a
    // CMS project — so editing the pricing block updates the rich-result
    // AggregateOffer + the facts strip in lockstep (the legacy section
    // accordion is hidden once a page row exists). Falls back to the
    // legacy project_sections.pricing only if no lx_pricing block is on
    // the tree (defence for an unexpectedly-shaped migration), and that
    // legacy row is also what the not-yet-migrated legacy branch reads.
    const pricingBlock = blocks.find((b) => b.blockType === 'lx_pricing')
    const legacyPricing = hydratedProject.sections.find(
      (s) => s.sectionKey === 'pricing',
    )?.data as PricingData | undefined
    const pricingData =
      (pricingBlock?.data as PricingData | undefined) ?? legacyPricing
    const siteOrigin = await getSiteOrigin()
    const ld = residenceLd({
      name: hydratedProject.project.name,
      tagline: hydratedProject.project.tagline,
      slug: hydratedProject.project.slug,
      // Phase 5: segment-aware project URL for the JSON-LD `url`.
      urlPath: projectUrl(hydratedProject.project.slug, segments),
      heroImage: heroVariants?.lg ?? null,
      location: hydratedProject.project.location,
      priceMin: pricingData?.price_min,
      priceMax: pricingData?.price_max,
      priceCurrency: pricingData?.price_currency,
      siteOrigin,
    })
    // Per-page schema ADDITIONS (explicit seo_meta override + breadcrumbs
    // Home › Projects › Project). residenceLd above is the project's
    // canonical PRIMARY structured data; this adds ONLY the override shape
    // (a project flipped to Product / FAQPage etc) + the breadcrumb — never
    // a default WebPage, so the residence primary isn't duplicated.
    const projectSchemaGraph = await buildProjectSchemaGraph(
      hydratedProject.project,
      siteOrigin,
      heroVariants?.lg ?? null,
    )

    return (
      <>
        <EditableMain
          pageId={pageRow.id}
          pageVersion={pageRow.version}
          blocks={blocks}
          media={media}
          projects={projects}
          posts={posts}
          postsLoop={postsLoop}
          postCardsByBlock={postCardsByBlock}
          themeMode={themeMode}
          session={session}
          editable={editable}
          preview={previewMode}
          showEmptyState={false}
          csrf={csrf}
          project={{
            id: hydratedProject.project.id,
            slug: hydratedProject.project.slug,
            name: hydratedProject.project.name,
            tagline: hydratedProject.project.tagline,
            status: hydratedProject.project.status,
            location: hydratedProject.project.location,
            brochure_pdf_id: hydratedProject.project.brochure_pdf_id,
            // Resolved pricing (from the lx_pricing block) so the
            // auto-derived lx_project_facts band reads the same source
            // as the JSON-LD AggregateOffer.
            pricing: pricingData ?? null,
          }}
        >
          {/* Only when the page's own blocks carry no h1, so a page has one. */}
          {!blocks.some((b) => b.blockType === 'lx_heading' && (b.data as { level?: string }).level === 'h1') && (
            <h1 className="sr-only">{hydratedProject.project.name}</h1>
          )}
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: safeJsonForScript(ld) }}
          />
          {projectSchemaGraph.map((node, i) => (
            <script
              key={i}
              type="application/ld+json"
              dangerouslySetInnerHTML={{ __html: safeJsonForScript(node) }}
            />
          ))}
        </EditableMain>

        {/* FactsStrip is NOT rendered page-level on the CMS branch —
           it's an in-tree lx_project_facts block (auto-derived from the
           project context) the backfill places right after the hero, so
           it sits in the legacy under-hero position instead of at the
           bottom of the page. */}

        {/* Cross-promotion rail — lives outside <main> as a
           page-level discovery surface, analogous to <footer>. Same
           positioning the legacy render used; lifted out so the
           CMS-tree branch and the legacy branch share one
           bottom-of-page experience. */}
        {extras.similarRail && (
          <SimilarProjectsRailSection
            projectId={hydratedProject.project.id}
            projectStatus={hydratedProject.project.status}
            projectLocation={hydratedProject.project.location}
          />
        )}

        {extras.stickyHeader && (
          <StickyHeader
            projectName={hydratedProject.project.name}
            projectStatus={hydratedProject.project.status}
          />
        )}
        {extras.whatsappBubble && contactInfo.phone && (
          <WhatsAppBubble
            phone={contactInfo.phone}
            projectName={hydratedProject.project.name}
          />
        )}
      </>
    )
  }

  // ─── Legacy project_sections render ───────────────────────────
  // Surviving path for projects that don't yet have a CMS block
  // tree (Mantebea, Anowaa as of this writing). Each project should
  // migrate by getting a `pages` row at its slug with the block tree
  // editors expect; once migrated this branch becomes unreachable
  // for that project. When ALL projects are migrated, this block
  // and every project-sections import above can be deleted.

  // Pre-CSRF nonce for the brochure + inquiry forms.
  const preCsrf = previewMode ? '' : await ensurePublicPreCsrf()

  const heroSection = hydratedProject.sections.find(
    (s) => s.sectionKey === 'hero',
  )
  const pricingSection = hydratedProject.sections.find(
    (s) => s.sectionKey === 'pricing',
  )
  const heroData = heroSection?.data as HeroData | undefined
  const pricingData = pricingSection?.data as PricingData | undefined

  const heroVariants = hydratedProject.project.hero_image_id
    ? hydratedProject.media.get(hydratedProject.project.hero_image_id)?.variants
    : null
  const siteOrigin = await getSiteOrigin()
  const ld = residenceLd({
    name: hydratedProject.project.name,
    tagline: hydratedProject.project.tagline,
    slug: hydratedProject.project.slug,
    // Phase 5: segment-aware project URL for the JSON-LD `url`.
    urlPath: projectUrl(hydratedProject.project.slug, segments),
    heroImage: heroVariants?.lg ?? null,
    location: hydratedProject.project.location,
    priceMin: pricingData?.price_min,
    priceMax: pricingData?.price_max,
    priceCurrency: pricingData?.price_currency,
    siteOrigin,
  })
  // Per-page schema ADDITIONS — same as the CMS branch above; the legacy
  // section render shares one additions graph so both render paths emit
  // identical per-page additions (override shape + breadcrumb only, no
  // duplicate residence primary).
  const projectSchemaGraph = await buildProjectSchemaGraph(
    hydratedProject.project,
    siteOrigin,
    heroVariants?.lg ?? null,
  )

  const ctx = {
    preCsrf,
    previewMode,
    projectId: hydratedProject.project.id,
    projectName: hydratedProject.project.name,
    projectTagline: hydratedProject.project.tagline,
    projectStatus: hydratedProject.project.status,
  }

  const remainingSections = hydratedProject.sections.filter(
    (s) => s.sectionKey !== 'hero',
  )

  return (
    <main>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonForScript(ld) }}
      />
      {projectSchemaGraph.map((node, i) => (
        <script
          key={i}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonForScript(node) }}
        />
      ))}
      <h1 className="sr-only">{hydratedProject.project.name}</h1>

      {heroSection &&
        renderSection(
          heroSection.sectionKey,
          heroSection.data,
          hydratedProject.media,
          ctx,
        )}

      <FactsStripSection
        status={hydratedProject.project.status}
        location={hydratedProject.project.location}
        pricing={pricingData ?? null}
      />

      {heroData && <SummarySection data={heroData} />}

      {remainingSections.map((s) => (
        <div key={s.id}>
          {renderSection(s.sectionKey, s.data, hydratedProject.media, ctx)}
        </div>
      ))}

      {extras.similarRail && (
        <SimilarProjectsRailSection
          projectId={hydratedProject.project.id}
          projectStatus={hydratedProject.project.status}
          projectLocation={hydratedProject.project.location}
        />
      )}

      {extras.stickyHeader && (
        <StickyHeader
          projectName={hydratedProject.project.name}
          projectStatus={hydratedProject.project.status}
        />
      )}
      {extras.whatsappBubble && contactInfo.phone && (
        <WhatsAppBubble
          phone={contactInfo.phone}
          projectName={hydratedProject.project.name}
        />
      )}
    </main>
  )
}

// Per-page structured-data graph for a project — ADDITIONS-ONLY on top of
// the residenceLd PRIMARY emitted at each render branch. Emits ONLY (a) a
// BreadcrumbList (Home › Projects › Project) and (b) the explicit per-page
// override shape when the operator flips schemaType (e.g. to Product /
// FAQPage). It NEVER emits a default WebPage — that would duplicate the
// residence primary already on the page. Shared by the CMS-page render
// branch and the legacy project_sections branch so both emit identical
// per-page additions. Returns an already-filtered ordered array
// (extraSchemaForEntity drops nulls + sub-2-crumb breadcrumbs); an empty
// override on a project yields just the breadcrumb.
async function buildProjectSchemaGraph(
  project: HydratedProjectRow,
  siteOrigin: string | null,
  heroImage: string | null,
): Promise<JsonLdObject[]> {
  const meta = parseSeoMeta(project.seo_meta)
  const seoSchema = await getSetting('seo_schema')
  const projectUrl = siteOrigin
    ? `${siteOrigin}/projects/${project.slug}`
    : `/projects/${project.slug}`
  const breadcrumbs = [
    { name: 'Home', url: siteOrigin ? `${siteOrigin}/` : '/' },
    { name: 'Projects', url: siteOrigin ? `${siteOrigin}/projects` : '/projects' },
    { name: project.name, url: projectUrl },
  ]
  return extraSchemaForEntity({
    entity: {
      kind: 'project',
      title: project.name,
      description: project.seo_description ?? project.tagline ?? undefined,
      url: projectUrl,
      image: heroImage ?? undefined,
    },
    override: { schemaType: meta.schemaType, schemaData: meta.schemaData },
    defaults: schemaDefaultsFromSetting(seoSchema),
    breadcrumbs,
  })
}
