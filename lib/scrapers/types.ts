import type { StockStatus } from "../db/client";

export interface ScrapedProduct {
  name: string;
  price: number;
  stockStatus: StockStatus;
  imageUrl: string | null;
}
