import { GetServerSideProps } from "next";
import { AudienceBoard, InboxBoard } from "../components/admin/CrmPanels";
import {
  advocateAudiences,
  bounceAudiences,
  collectorBands,
  firstTimeBuyers,
  holderAdvocateAudience,
  studioAudiences,
  type Audience,
} from "../../utils/crmAudiences";
import { planInbox, visibleItems } from "../../utils/crmInbox";

const now = new Date("2026-12-04T12:00:00.000Z");

export const getServerSideProps: GetServerSideProps = async () => {
  if (process.env.CRM_FIXTURE_PREVIEW !== "true") return { notFound: true };
  return { props: {} };
};

export default function CrmPreview() {
  const posts = [
    { actorId: "111", postId: "9001", at: "2026-12-02T00:00:00.000Z" },
    { actorId: "222", postId: "9002", at: "2026-12-03T00:00:00.000Z" },
    { actorId: "111", postId: "8001", at: "2026-11-25T00:00:00.000Z" },
  ];
  const holders = [
    { wallet: "FixtureWalletA", twitterId: "111", totalMonkes: 2 },
    { wallet: null, twitterId: null, totalMonkes: 3 },
    { wallet: "FixtureWalletC", twitterId: null, totalMonkes: 6 },
  ];
  const audiences: Audience[] = [
    ...advocateAudiences({ posts, holders, now }),
    holderAdvocateAudience({ posts, holders, now }),
    firstTimeBuyers({
      sales: [
        { wallet: "FixtureWalletA", at: "2026-12-02T00:00:00.000Z" },
        { wallet: "FixtureWalletB", at: "2026-10-01T00:00:00.000Z" },
      ],
      missingBuyer: 1,
      now,
    }),
    ...collectorBands(holders, now),
    ...bounceAudiences({
      available: true,
      fixture: true,
      now,
      sessions: [
        { playerId: "player-new", at: "2026-12-03T00:00:00.000Z" },
        { playerId: "player-regular", at: "2026-11-10T00:00:00.000Z" },
        { playerId: "player-regular", at: "2026-11-20T00:00:00.000Z" },
        { playerId: "player-regular", at: "2026-12-01T00:00:00.000Z" },
      ],
      purchases: [{ buyerId: "player-shop", at: "2026-12-02T00:00:00.000Z" }],
    }),
    ...studioAudiences({
      available: true,
      fixture: true,
      now,
      creations: [{ creationId: "creation-1", wallet: "FixtureWalletA", at: "2026-12-02T00:00:00.000Z" }],
    }),
  ];
  const inbox = planInbox({
    now,
    cap: 12,
    existing: [],
    replies: posts.map((post) => ({ postId: post.postId, actorId: post.actorId })),
    approvals: [{ caseId: "cc_fixture" }],
    spotlights: [{ creationId: "creation-1", wallet: "FixtureWalletA" }],
  });

  return (
    <main className="min-h-screen bg-black p-6 text-white">
      <h1 className="text-sm font-bold lowercase">crm fixture preview</h1>
      <p className="mt-2 max-w-2xl text-xxs text-amber-300">
        Fixture data for layout only. Bounce and Studio are still waiting for a source. This page is not the live admin.
      </p>
      <div className="mt-6">
        <AudienceBoard audiences={audiences} />
      </div>
      <div className="mt-8">
        <InboxBoard items={visibleItems(inbox.items, now)} waiting={[]} onChange={() => undefined} />
      </div>
    </main>
  );
}
