import { markets } from './market.ts'
import stocks from '../ibkr-symbols.json' with { type: 'json' }

const aliases: Record<string, string[]> = {
  AAPL: ['apple'], MSFT: ['microsoft'], NVDA: ['nvidia', 'n vidia'],
  AMZN: ['amazon'], GOOGL: ['google', 'alphabet'], META: ['facebook'],
  TSLA: ['tesla'], SPY: ['s and p 500', 's p 500', 's and p five hundred'],
  QQQ: ['triple q'], IWM: ['russell 2000', 'russell two thousand'],
  BTC: ['bitcoin'], ETH: ['ethereum', 'ether'], SOL: ['solana'],
  XRP: ['ripple'], DOGE: ['dogecoin'], ADA: ['cardano'],
  LINK: ['chainlink'], LTC: ['litecoin']
}

export function findMarket(transcript: string) {
  const phrase = transcript.toLowerCase().replaceAll('&', ' and ')
    .replace(/[^a-z0-9]+/g, ' ').trim()
  const words = ' ' + phrase + ' '
  const matches = [...stocks, ...markets].filter(symbol => {
    const ticker = symbol.toLowerCase()
    const names = [ticker, ticker.split('').join(' '), ...aliases[symbol]]
    return names.some(name => words.includes(' ' + name + ' '))
  })
  if (matches.length !== 1) return
  const symbol = matches[0]
  return { symbol, stock: stocks.includes(symbol) }
}
