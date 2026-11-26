// Listings now come straight from the chain, alongside sales: Magic Eden no
// longer returns cNFT activity, so /api/activity reads the Saga Monke Merkle
// tree via Helius and posts both sales and new listings (with trait-role
// pings). This route is kept so anything still calling /api/listings works.
import handler from "./activity";

export const maxDuration = 60; // seconds
export const dynamic = "force-dynamic";

export default handler;
