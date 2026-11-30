interface DashboardStandard {
  id: string;
  serialNo: string;
  model: string;
  firstPublishedOn: string;
}

interface DashboardProduction {
  date: string;
  actual: number;
  defects: number;
  rate: number | null;
}

export interface DashboardSummary {
  period: { from: string; to: string };
  cards: {
    hr?: { active: number; joined: number; resigned: number } | 'unavailable';
    standards: { firstPublished: number; active: number; recent: DashboardStandard[] } | 'unavailable';
    assembly?: (DashboardProduction & { plan: number }) | null | 'unavailable';
    injection?: DashboardProduction | null | 'unavailable';
    quotations?: { total: number; domestic: number; international: number } | 'unavailable';
  };
}
