import { GetServerSideProps } from "next";
import { AudienceBoard, BounceBoard, InboxBoard } from "../components/admin/CrmPanels";
import {
  advocateAudiences,
  bounceAudiences,
  bounceFunnel,
  collectorBands,
  firstTimeBuyers,
  holderAdvocateAudience,
  studioAudiences,
  type Audience,
  type BounceWeeklyReport,
} from "../../utils/crmAudiences";
import { planInbox, visibleItems } from "../../utils/crmInbox";

const now = new Date("2026-12-04T12:00:00.000Z");

const bounceReport: BounceWeeklyReport = {
  generatedAt: "2026-12-04T12:00:00.000Z",
  sessionsSince: "2026-11-10",
  coverage: ["Wallet players are counted once per week.", "The open week is marked partial."],
  weeks: [
    {
      weekStart: "2026-11-23",
      partial: false,
      newDevices: 6,
      newWalletPlayers: 3,
      newWalletPlayersReturnedNextWeek: 1,
      activeWalletPlayers: 7,
      returningWalletPlayers: 5,
      buyers: 2,
      firstTimeBuyers: 1,
    },
    {
      weekStart: "2026-11-30",
      partial: true,
      newDevices: 8,
      newWalletPlayers: 4,
      newWalletPlayersReturnedNextWeek: null,
      activeWalletPlayers: 6,
      returningWalletPlayers: 2,
      buyers: 1,
      firstTimeBuyers: 1,
    },
  ],
};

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
    ...bounceAudiences({ report: bounceReport, now }),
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
        Fixture data for layout only. Lapsed players and Studio are still waiting for a source. This page is not the live admin.
      </p>
      <BounceBoard state="live" coverage={bounceReport.coverage} sessionsSince={bounceReport.sessionsSince} funnel={bounceFunnel(bounceReport)} />
      <div className="mt-6">
        <AudienceBoard audiences={audiences} />
      </div>
      <div className="mt-8">
        <InboxBoard items={visibleItems(inbox.items, now)} waiting={[]} onChange={() => undefined} />
      </div>
    </main>
  );
}
