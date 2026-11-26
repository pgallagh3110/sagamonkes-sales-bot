import { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../utils/mongoConnect";
import { ImageFile, downloadFirstImage, postDiscordWithImage } from "../../../utils/media";

const dbCollection = 'sales';

export const maxDuration = 60; // 60 seconds
export const dynamic = 'force-dynamic';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    const client = await getClient();
    const db = client.db();
    const collection = db.collection(dbCollection);

    const now = new Date();
    const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const topSales = await collection.find({
      createdAt: { $gte: twentyFourHoursAgo } ,
      collection: {$eq: process.env.COLLECTION}

    }).sort({ price: -1 }).limit(12).toArray();

    if (topSales.length === 0) {
      return res.status(200).json({ message: 'No sales in the past 24 hours' });
    }

    const embedFields = topSales.map((sale, index) => ({

      name: `${index + 1}`,
      value: `[Saga Monke #${sale.image.match(/(\d+)\.png$/)?.[1]}](https://solana.fm/address/${sale.tokenMint})\nPrice: ${sale.price.toFixed(2)} ◎`,
      inline: true
    }));

    const topSale = topSales[0];

    // Only post with the top sale's actual image
    const image = await downloadFirstImage([topSale.image]);
    if (!image) {
      console.error("Top sale image not available, not posting:", topSale.image);
      return res.status(503).json({ error: "Top sale image not available, try again" });
    }

    const embed = {
      content: null,
      embeds: [{
        title: 'Top Saga Monke 24hr Sales',
        color: 16486972,
        fields: embedFields,
        // image + footer icon are attached as files by postDiscordWithImage
        timestamp: new Date().toISOString(),
        footer: { text: "MonkeSales: 24hr Sales" }
      }],
    };

    await sendToDiscord(embed, image);

    res.status(200).json({ message: 'Success' });
  } catch (error) {
    console.error('Error fetching top sales or sending to Discord:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

async function sendToDiscord(embed: any, image: ImageFile) {
  const webhook = process.env.DISCORD_WEBHOOK;

  if (!webhook) {
    console.error("DISCORD_WEBHOOK is not defined");
    return;
  }

  await postDiscordWithImage(webhook, embed, image);
  console.log("Discord top sales posted");
}
