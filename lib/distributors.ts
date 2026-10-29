export interface DistributorInfo {
  label: string;
  homepage: string;
}

export const DISTRIBUTOR_INFO: Record<string, DistributorInfo> = {
  kytoyscollection: {
    label: "夢迴玩物",
    homepage: "https://kytoyscollection.easy.co",
  },
  uninhabitedisland: {
    label: "無人島玩具",
    homepage: "https://theuninhabitedisland.com",
  },
  toyer: {
    label: "玩具給庫",
    homepage: "https://www.toyer-gk.com",
  },
  toystation: {
    label: "玩驛 Toy Station",
    homepage: "https://www.toystation.com.tw",
  },
  // 2026-10-29 新增（Terry 10-25 名單中可靜態抓取的五家）
  notwogk: {
    label: "不二GK",
    homepage: "https://www.notwogk.com",
  },
  gknation: {
    label: "GK國度",
    homepage: "https://www.gk-nation.com",
  },
  onegotoys: {
    label: "玩購",
    homepage: "https://onegotoys.easy.co",
  },
  scctoys: {
    label: "SCC玩具屋",
    homepage: "https://www.scctoys.com.tw",
  },
  jigk: {
    label: "吉Toys",
    homepage: "https://jigk.com.tw",
  },
};

export function distributorLabel(id: string): string {
  return DISTRIBUTOR_INFO[id]?.label ?? id;
}
