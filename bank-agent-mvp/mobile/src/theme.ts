export const colors = {
  bg: '#F4F6F8', card: '#FFFFFF', primary: '#21A038', primaryDark: '#107F8C', text: '#1F2933', muted: '#6B7785',
  border: '#E1E6EB', user: '#21A038', userText: '#FFFFFF', warn: '#B7791F', warnBg: '#FFF8E6', danger: '#C53030',
  dangerBg: '#FFF0F0', info: '#2B7DE9',
};

export const fmtMoney = (v: string | number, cur = 'BYN') => {
  const n = Number(v);
  const s = Math.abs(n).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${n < 0 ? '−' : ''}${s} ${cur}`;
};
export const mask = (acc?: string | null) => (acc ? `…${acc.slice(-4)}` : '—');
