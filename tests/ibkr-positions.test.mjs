import test from 'node:test'
import assert from 'node:assert/strict'
import { parseStatement } from '../src/statement.ts'
import { parseFlex } from '../src/flex.ts'

const csv = `Statement,Header,Field Name,Field Value
Statement,Data,Period,"December 11, 2026"
Account Information,Data,Account,DU999999
Account Information,Data,Base Currency,USD
Net Asset Value,Header,Asset Class,Prior Total,Current Long,Current Short,Current Total,Change
Net Asset Value,Data,Cash,0,0,0,0,0
Net Asset Value,Data,Total,1250,1200,0,"1,200.00",-50
Open Positions,Header,DataDiscriminator,Asset Category,Currency,Symbol,Quantity,Mult,Cost Price,Cost Basis,Close Price,Value,Unrealized P/L,Code
Open Positions,Data,Summary,Stocks,USD,AMD,10,1,125,1250,120,1200,-50,
Open Positions,Data,Summary,Stocks,USD,ZERO,0,1,10,0,10,0,0,`

function xmlNode(tagName, attributes = {}, children = []) {
  return {
    tagName,
    children,
    getAttribute: name => attributes[name] ?? null,
    querySelectorAll(selector) {
      const attribute = /^\[(.+)\]$/.exec(selector)?.[1]
      const walk = node => [node, ...node.children.flatMap(walk)]
      return children.flatMap(walk).filter(node => attribute ? node.getAttribute(attribute) !== null : node.tagName === selector)
    },
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null }
  }
}

function flexXml(position) {
  const openPosition = xmlNode('OpenPosition', {
    symbol: 'ZERO', currency: 'USD', position, levelOfDetail: 'SUMMARY', reportDate: '20261211',
    description: 'Zero row', listingExchange: 'NASDAQ', assetCategory: 'STK',
    markPrice: '10', costBasisPrice: '10', positionValue: '0', fifoPnlUnrealized: '0'
  })
  const openPositions = xmlNode('OpenPositions', {}, position === undefined ? [] : [openPosition])
  const summary = xmlNode('EquitySummaryByReportDateInBase', { reportDate: '20261211', total: '12345', cash: '1500' })
  const summaryWrap = xmlNode('EquitySummaryInBase', {}, [summary])
  const account = xmlNode('AccountInformation', { accountId: 'U123', currency: 'USD' })
  const statement = xmlNode('FlexStatement', { toDate: '20261211' }, [account, summaryWrap, openPositions])
  return xmlNode('#document', {}, [statement])
}

test('IBKR position snapshots skip explicit zero-quantity rows but retain signed shorts', () => {
  const parsed = parseStatement(csv)
  assert.deepEqual(parsed.holdings.map(row => row.symbol), ['AMD'])
  const short = parseStatement(csv.replace('AMD,10,1', 'AMD,-10,1').replace('1250,120', '-1250,120').replace('1200,-50', '-1200,50'))
  assert.equal(short.holdings[0].quantity, -10)

  const flex = parseFlex('', () => flexXml('0'))
  assert.deepEqual(flex.holdings, [])
  const flexShort = parseFlex('', () => flexXml('-2'))
  assert.equal(flexShort.holdings[0].quantity, -2)
})
