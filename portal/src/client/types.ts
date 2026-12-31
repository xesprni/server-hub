export type Site = {
  methods: string[];
  name: string;
  slogan: string;
  logo: string;
  revision: number;
  prefix: string;
  resolved_locale: string;
};
export type Profile = {
  id: string;
  email: string;
  nickname: string;
  timezone: string;
  locale: string;
  enrolled: boolean;
  revision: number;
};
export type Price = {
  id: string;
  months: number;
  minor: string;
  currency: "USD";
  exponent: 2;
};
export type Offer = {
  revision: number;
  slug: string;
  title: string;
  description: string;
  scene: string;
  featured: boolean;
  devices: number;
  mbps: number;
  period_days: number;
  quota_gb: number;
  clients: string;
  regions: string;
  routing: boolean;
  prices: Price[];
  resolved_locale: string;
};
export type Session = {
  id: string;
  device: string;
  seen: string;
  current: boolean;
};
export type Event = { action: string; at: string };
export type Context = { profile: Profile | null };
