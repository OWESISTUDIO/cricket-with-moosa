export interface ProConfig {
  v: 1;
  issued: number;
  plans: { days: number; price: string; label: string }[];
  pay: { jazzcash?: string; easypaisa?: string; name?: string; whatsapp?: string };
  note?: string;
  revoked?: string[];
}

export const PRO_PUBLIC_KEY = '4fd3af2a5c4f828d7847e70b5ce5894507cf18928b8ba45d48d6c06d162891b3';
export const PRO_CONFIG_TOPIC = 'cricketwithmoosa/v1/pro-config';
export const DEFAULT_CONFIG: ProConfig = {
  v: 1,
  issued: 0,
  plans: [
    { days: 30, price: 'Rs 3,500', label: '1 month' },
    { days: 365, price: 'Rs 20,000', label: '1 year' },
  ],
  pay: {},
};
