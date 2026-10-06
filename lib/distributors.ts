export interface DistributorInfo {
  label: string;
  homepage: string;
}

export const DISTRIBUTOR_INFO: Record<string, DistributorInfo> = {
  kytoyscollection: {
    label: "KY Toys",
    homepage: "https://kytoyscollection.easy.co",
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
