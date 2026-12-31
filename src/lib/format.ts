const pesoFormatter = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });

const philippineDateTimeFormatter = new Intl.DateTimeFormat('en-PH', {
  timeZone: 'Asia/Manila',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

export const peso = (n: number) => pesoFormatter.format(n);

export const formatPhilippineDateTime = (value: string | number | Date) =>
  philippineDateTimeFormatter.format(new Date(value));
