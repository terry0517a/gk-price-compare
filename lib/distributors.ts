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
};

export function distributorLabel(id: string): string {
  return DISTRIBUTOR_INFO[id]?.label ?? id;
}
