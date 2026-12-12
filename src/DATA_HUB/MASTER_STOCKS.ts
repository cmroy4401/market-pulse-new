// src/DATA_HUB/MASTER_STOCKS.ts

import type { MasterInstrument } from './MARKET_TYPES';
import { getSectorForStock, resolveCanonicalSectorId } from './MASTER_SECTORS';

/**
 * ============================================================================
 * CANONICAL MASTER F&O STOCKS REGISTRY (220 VALIDATED NSE F&O STOCKS)
 * Single Responsibility: Verified Upstox v2/v3 NSE_EQ|<ISIN> keys, default
 * lot sizes, single-source sector binding from MASTER_SECTORS, ISIN & suffix
 * normalization, and O(1) lookup indexes.
 * Zero UI, zero network fetch, zero synthetic/guessed instrument keys.
 * ============================================================================
 */

function defineStock(
  symbol: string,
  name: string,
  instrumentKey: string,
  lot: number
): MasterInstrument {
  const sector = getSectorForStock(symbol);
  return Object.freeze({
    symbol,
    name,
    instrumentKey,
    isIndex: false,
    lot,
    sectorId: sector?.id,
    sectorName: sector?.name,
  });
}

export const MASTER_STOCKS: readonly MasterInstrument[] = Object.freeze([
  defineStock('360ONE', '360 ONE WAM Limited', 'NSE_EQ|INE466L01038', 500),
  defineStock('ABB', 'ABB India Limited', 'NSE_EQ|INE117A01022', 125),
  defineStock('ABCAPITAL', 'Aditya Birla Capital Limited', 'NSE_EQ|INE674K01013', 3100),
  defineStock('ADANIENSOL', 'Adani Energy Solutions Limited', 'NSE_EQ|INE931S01010', 675),
  defineStock('ADANIENT', 'Adani Enterprises Limited', 'NSE_EQ|INE423A01024', 309),
  defineStock('ADANIGREEN', 'Adani Green Energy Limited', 'NSE_EQ|INE364U01010', 600),
  defineStock('ADANIPORTS', 'Adani Ports and Special Economic Zone Limited', 'NSE_EQ|INE742F01042', 475),
  defineStock('ADANIPOWER', 'Adani Power Limited', 'NSE_EQ|INE814H01029', 3550),
  defineStock('ALKEM', 'Alkem Laboratories Limited', 'NSE_EQ|INE540L01014', 125),
  defineStock('AMBER', 'Amber Enterprises India Limited', 'NSE_EQ|INE371P01015', 100),
  defineStock('AMBUJACEM', 'Ambuja Cements Limited', 'NSE_EQ|INE079A01024', 1200),
  defineStock('ANANDRATHI', 'Anand Rathi Wealth Limited', 'NSE_EQ|INE463V01026', 200),
  defineStock('ANGELONE', 'Angel One Limited', 'NSE_EQ|INE732I01021', 2500),
  defineStock('APLAPOLLO', 'APL Apollo Tubes Limited', 'NSE_EQ|INE702C01027', 350),
  defineStock('APOLLOHOSP', 'Apollo Hospitals Enterprise Limited', 'NSE_EQ|INE437A01024', 125),
  defineStock('ASHOKLEY', 'Ashok Leyland Limited', 'NSE_EQ|INE208A01029', 5000),
  defineStock('ASIANPAINT', 'Asian Paints Limited', 'NSE_EQ|INE021A01026', 250),
  defineStock('ASTRAL', 'Astral Limited', 'NSE_EQ|INE006I01046', 425),
  defineStock('ATHERENERG', 'Ather Energy Limited', 'NSE_EQ|INE0LEZ01016', 500),
  defineStock('AUBANK', 'AU Small Finance Bank Limited', 'NSE_EQ|INE949L01017', 1000),
  defineStock('AUROPHARMA', 'Aurobindo Pharma Limited', 'NSE_EQ|INE406A01037', 550),
  defineStock('AXISBANK', 'Axis Bank Limited', 'NSE_EQ|INE238A01034', 625),
  defineStock('BAJAJ-AUTO', 'Bajaj Auto Limited', 'NSE_EQ|INE917I01010', 75),
  defineStock('BAJAJFINSV', 'Bajaj Finserv Limited', 'NSE_EQ|INE918I01026', 300),
  defineStock('BAJAJHLDNG', 'Bajaj Holdings & Investment Limited', 'NSE_EQ|INE118A01012', 75),
  defineStock('BAJFINANCE', 'Bajaj Finance Limited', 'NSE_EQ|INE296A01032', 750),
  defineStock('BANDHANBNK', 'Bandhan Bank Limited', 'NSE_EQ|INE545U01014', 3600),
  defineStock('BANKBARODA', 'Bank of Baroda', 'NSE_EQ|INE028A01039', 2925),
  defineStock('BANKINDIA', 'Bank of India', 'NSE_EQ|INE084A01016', 5200),
  defineStock('BDL', 'Bharat Dynamics Limited', 'NSE_EQ|INE171Z01026', 425),
  defineStock('BEL', 'Bharat Electronics Limited', 'NSE_EQ|INE263A01024', 1425),
  defineStock('BHARATFORG', 'Bharat Forge Limited', 'NSE_EQ|INE465A01025', 500),
  defineStock('BHARTIARTL', 'Bharti Airtel Limited', 'NSE_EQ|INE397D01024', 475),
  defineStock('BHEL', 'Bharat Heavy Electricals Limited', 'NSE_EQ|INE257A01026', 2625),
  defineStock('BIOCON', 'Biocon Limited', 'NSE_EQ|INE376G01013', 2500),
  defineStock('BLUESTARCO', 'Blue Star Limited', 'NSE_EQ|INE472A01039', 325),
  defineStock('BOSCHLTD', 'Bosch Limited', 'NSE_EQ|INE323A01026', 25),
  defineStock('BPCL', 'Bharat Petroleum Corporation Limited', 'NSE_EQ|INE029A01011', 1975),
  defineStock('BRITANNIA', 'Britannia Industries Limited', 'NSE_EQ|INE216A01030', 125),
  defineStock('BSE', 'BSE Limited', 'NSE_EQ|INE118H01025', 200),
  defineStock('CAMS', 'Computer Age Management Services Limited', 'NSE_EQ|INE596I01020', 825),
  defineStock('CANBK', 'Canara Bank', 'NSE_EQ|INE476A01022', 6750),
  defineStock('CDSL', 'Central Depository Services (India) Limited', 'NSE_EQ|INE736A01011', 475),
  defineStock('CGPOWER', 'CG Power and Industrial Solutions Limited', 'NSE_EQ|INE067A01029', 850),
  defineStock('CHOLAFIN', 'Cholamandalam Investment and Finance Company Limited', 'NSE_EQ|INE121A01024', 625),
  defineStock('CIPLA', 'Cipla Limited', 'NSE_EQ|INE059A01026', 425),
  defineStock('COALINDIA', 'Coal India Limited', 'NSE_EQ|INE522F01014', 1350),
  defineStock('COCHINSHIP', 'Cochin Shipyard Limited', 'NSE_EQ|INE704P01025', 400),
  defineStock('COFORGE', 'Coforge Limited', 'NSE_EQ|INE591G01025', 475),
  defineStock('COLPAL', 'Colgate-Palmolive (India) Limited', 'NSE_EQ|INE259A01022', 275),
  defineStock('CONCOR', 'Container Corporation of India Limited', 'NSE_EQ|INE111A01025', 1250),
  defineStock('COROMANDEL', 'Coromandel International Limited', 'NSE_EQ|INE169A01031', 350),
  defineStock('CROMPTON', 'Crompton Greaves Consumer Electricals Limited', 'NSE_EQ|INE299U01018', 2150),
  defineStock('CUB', 'City Union Bank Limited', 'NSE_EQ|INE491A01021', 3200),
  defineStock('CUMMINSIND', 'Cummins India Limited', 'NSE_EQ|INE298A01020', 200),
  defineStock('DABUR', 'Dabur India Limited', 'NSE_EQ|INE016A01026', 1250),
  defineStock('DALBHARAT', 'Dalmia Bharat Limited', 'NSE_EQ|INE00R701025', 325),
  defineStock('DATAPATTNS', 'Data Patterns (India) Limited', 'NSE_EQ|INE0IX101010', 200),
  defineStock('DELHIVERY', 'Delhivery Limited', 'NSE_EQ|INE148O01028', 2075),
  defineStock('DIVISLAB', "Divi's Laboratories Limited", 'NSE_EQ|INE361B01024', 100),
  defineStock('DIXON', 'Dixon Technologies (India) Limited', 'NSE_EQ|INE935N01020', 50),
  defineStock('DLF', 'DLF Limited', 'NSE_EQ|INE271C01023', 950),
  defineStock('DMART', 'Avenue Supermarts Limited', 'NSE_EQ|INE192R01011', 150),
  defineStock('DRREDDY', "Dr. Reddy's Laboratories Limited", 'NSE_EQ|INE089A01031', 625),
  defineStock('EICHERMOT', 'Eicher Motors Limited', 'NSE_EQ|INE066A01021', 100),
  defineStock('ENRIN', 'Siemens Energy India Limited', 'NSE_EQ|INE1NPP01017', 125),
  defineStock('ETERNAL', 'Eternal Limited (Zomato)', 'NSE_EQ|INE758T01015', 2425),
  defineStock('FEDERALBNK', 'The Federal Bank Limited', 'NSE_EQ|INE171A01029', 2500),
  defineStock('FORCEMOT', 'Force Motors Limited', 'NSE_EQ|INE451A01017', 25),
  defineStock('FORTIS', 'Fortis Healthcare Limited', 'NSE_EQ|INE061F01013', 775),
  defineStock('GAIL', 'GAIL (India) Limited', 'NSE_EQ|INE129A01019', 3550),
  defineStock('GLENMARK', 'Glenmark Pharmaceuticals Limited', 'NSE_EQ|INE935A01035', 375),
  defineStock('GMRAIRPORT', 'GMR Airports Infrastructure Limited', 'NSE_EQ|INE776C01039', 6975),
  defineStock('GODFRYPHLP', 'Godfrey Phillips India Limited', 'NSE_EQ|INE260B01028', 275),
  defineStock('GODREJCP', 'Godrej Consumer Products Limited', 'NSE_EQ|INE102D01028', 500),
  defineStock('GODREJPROP', 'Godrej Properties Limited', 'NSE_EQ|INE484J01027', 325),
  defineStock('GRASIM', 'Grasim Industries Limited', 'NSE_EQ|INE047A01021', 250),
  defineStock('GVT&D', 'GE Vernova T&D India Limited', 'NSE_EQ|INE200A01026', 125),
  defineStock('HAL', 'Hindustan Aeronautics Limited', 'NSE_EQ|INE066F01020', 150),
  defineStock('HAVELLS', 'Havells India Limited', 'NSE_EQ|INE176B01034', 500),
  defineStock('HCLTECH', 'HCL Technologies Limited', 'NSE_EQ|INE860A01027', 400),
  defineStock('HDFCAMC', 'HDFC Asset Management Company Limited', 'NSE_EQ|INE127D01025', 300),
  defineStock('HDFCBANK', 'HDFC Bank Limited', 'NSE_EQ|INE040A01034', 650),
  defineStock('HDFCLIFE', 'HDFC Life Insurance Company Limited', 'NSE_EQ|INE795G01014', 1100),
  defineStock('HEROMOTOCO', 'Hero MotoCorp Limited', 'NSE_EQ|INE158A01026', 150),
  defineStock('HINDALCO', 'Hindalco Industries Limited', 'NSE_EQ|INE038A01020', 700),
  defineStock('HINDPETRO', 'Hindustan Petroleum Corporation Limited', 'NSE_EQ|INE094A01015', 2025),
  defineStock('HINDUNILVR', 'Hindustan Unilever Limited', 'NSE_EQ|INE030A01027', 300),
  defineStock('HINDZINC', 'Hindustan Zinc Limited', 'NSE_EQ|INE267A01025', 1225),
  defineStock('HYUNDAI', 'Hyundai Motor India Limited', 'NSE_EQ|INE0V6F01027', 275),
  defineStock('ICICIBANK', 'ICICI Bank Limited', 'NSE_EQ|INE090A01021', 700),
  defineStock('ICICIGI', 'ICICI Lombard General Insurance Company Limited', 'NSE_EQ|INE765G01017', 325),
  defineStock('ICICIPRULI', 'ICICI Prudential Life Insurance Company Limited', 'NSE_EQ|INE726G01019', 925),
  defineStock('IDEA', 'Vodafone Idea Limited', 'NSE_EQ|INE669E01016', 71475),
  defineStock('IDFCFIRSTB', 'IDFC FIRST Bank Limited', 'NSE_EQ|INE092T01019', 9275),
  defineStock('IEX', 'Indian Energy Exchange Limited', 'NSE_EQ|INE022Q01020', 4350),
  defineStock('INDHOTEL', 'The Indian Hotels Company Limited', 'NSE_EQ|INE053A01029', 1000),
  defineStock('INDIANB', 'Indian Bank', 'NSE_EQ|INE562A01011', 1000),
  defineStock('INDIGO', 'InterGlobe Aviation Limited', 'NSE_EQ|INE646L01027', 150),
  defineStock('INDUSINDBK', 'IndusInd Bank Limited', 'NSE_EQ|INE095A01012', 700),
  defineStock('INDUSTOWER', 'Indus Towers Limited', 'NSE_EQ|INE121J01017', 1700),
  defineStock('INFY', 'Infosys Limited', 'NSE_EQ|INE009A01021', 400),
  defineStock('INOXWIND', 'Inox Wind Limited', 'NSE_EQ|INE066P01011', 6400),
  defineStock('IOC', 'Indian Oil Corporation Limited', 'NSE_EQ|INE242A01010', 4875),
  defineStock('IREDA', 'Indian Renewable Energy Development Agency Limited', 'NSE_EQ|INE202E01016', 4525),
  defineStock('IRFC', 'Indian Railway Finance Corporation Limited', 'NSE_EQ|INE053F01010', 5425),
  defineStock('ITC', 'ITC Limited', 'NSE_EQ|INE154A01025', 1725),
  defineStock('JINDALSTEL', 'Jindal Steel & Power Limited', 'NSE_EQ|INE749A01030', 625),
  defineStock('JIOFIN', 'Jio Financial Services Limited', 'NSE_EQ|INE758E01017', 2350),
  defineStock('JSWENERGY', 'JSW Energy Limited', 'NSE_EQ|INE121E01018', 1075),
  defineStock('JSWSTEEL', 'JSW Steel Limited', 'NSE_EQ|INE019A01038', 675),
  defineStock('JUBLFOOD', 'Jubilant FoodWorks Limited', 'NSE_EQ|INE797F01020', 1250),
  defineStock('KALYANKJIL', 'Kalyan Jewellers India Limited', 'NSE_EQ|INE303R01014', 1350),
  defineStock('KARURVYSYA', 'The Karur Vysya Bank Limited', 'NSE_EQ|INE036D01028', 3000),
  defineStock('KAYNES', 'Kaynes Technology India Limited', 'NSE_EQ|INE918Z01012', 150),
  defineStock('KEI', 'KEI Industries Limited', 'NSE_EQ|INE878B01027', 175),
  defineStock('KFINTECH', 'KFin Technologies Limited', 'NSE_EQ|INE138Y01010', 575),
  defineStock('KOTAKBANK', 'Kotak Mahindra Bank Limited', 'NSE_EQ|INE237A01036', 2000),
  defineStock('KPITTECH', 'KPIT Technologies Limited', 'NSE_EQ|INE04I401011', 775),
  defineStock('LAURUSLABS', 'Laurus Labs Limited', 'NSE_EQ|INE947Q01028', 850),
  defineStock('LICHSGFIN', 'LIC Housing Finance Limited', 'NSE_EQ|INE115A01026', 1000),
  defineStock('LICI', 'Life Insurance Corporation of India', 'NSE_EQ|INE0J1Y01017', 1400),
  defineStock('LODHA', 'Macrotech Developers Limited (Lodha)', 'NSE_EQ|INE670K01029', 625),
  defineStock('LT', 'Larsen & Toubro Limited', 'NSE_EQ|INE018A01030', 175),
  defineStock('LTF', 'L&T Finance Limited', 'NSE_EQ|INE498L01015', 2250),
  defineStock('LTM', 'LTIMindtree Limited', 'NSE_EQ|INE214T01019', 150),
  defineStock('LUPIN', 'Lupin Limited', 'NSE_EQ|INE326A01037', 425),
  defineStock('M&M', 'Mahindra & Mahindra Limited', 'NSE_EQ|INE101A01026', 200),
  defineStock('MAHABANK', 'Bank of Maharashtra', 'NSE_EQ|INE457A01014', 9250),
  defineStock('MANAPPURAM', 'Manappuram Finance Limited', 'NSE_EQ|INE522D01027', 3000),
  defineStock('MANKIND', 'Mankind Pharma Limited', 'NSE_EQ|INE634S01028', 250),
  defineStock('MARICO', 'Marico Limited', 'NSE_EQ|INE196A01026', 1200),
  defineStock('MARUTI', 'Maruti Suzuki India Limited', 'NSE_EQ|INE585B01010', 50),
  defineStock('MAXHEALTH', 'Max Healthcare Institute Limited', 'NSE_EQ|INE027H01010', 525),
  defineStock('MAZDOCK', 'Mazagon Dock Shipbuilders Limited', 'NSE_EQ|INE249Z01020', 225),
  defineStock('MCX', 'Multi Commodity Exchange of India Limited', 'NSE_EQ|INE745G01043', 225),
  defineStock('MFSL', 'Max Financial Services Limited', 'NSE_EQ|INE180A01020', 400),
  defineStock('MOTHERSON', 'Samvardhana Motherson International Limited', 'NSE_EQ|INE775A01035', 6150),
  defineStock('MOTILALOFS', 'Motilal Oswal Financial Services Limited', 'NSE_EQ|INE338I01027', 775),
  defineStock('MPHASIS', 'Mphasis Limited', 'NSE_EQ|INE356A01018', 275),
  defineStock('MUTHOOTFIN', 'Muthoot Finance Limited', 'NSE_EQ|INE414G01012', 275),
  defineStock('NAM-INDIA', 'Nippon Life India Asset Management Limited', 'NSE_EQ|INE298J01013', 625),
  defineStock('NATIONALUM', 'National Aluminium Company Limited', 'NSE_EQ|INE139A01034', 1875),
  defineStock('NAUKRI', 'Info Edge (India) Limited', 'NSE_EQ|INE663F01032', 550),
  defineStock('NAVINFLUOR', 'Navin Fluorine International Limited', 'NSE_EQ|INE048G01026', 175),
  defineStock('NBCC', 'NBCC (India) Limited', 'NSE_EQ|INE095N01031', 6500),
  defineStock('NESTLEIND', 'Nestle India Limited', 'NSE_EQ|INE239A01024', 500),
  defineStock('NHPC', 'NHPC Limited', 'NSE_EQ|INE848E01016', 6950),
  defineStock('NMDC', 'NMDC Limited', 'NSE_EQ|INE584A01023', 6750),
  defineStock('NTPC', 'NTPC Limited', 'NSE_EQ|INE733E01010', 1500),
  defineStock('NYKAA', 'FSN E-Commerce Ventures Limited (Nykaa)', 'NSE_EQ|INE388Y01029', 3125),
  defineStock('OBEROIRLTY', 'Oberoi Realty Limited', 'NSE_EQ|INE093I01010', 350),
  defineStock('OFSS', 'Oracle Financial Services Software Limited', 'NSE_EQ|INE881D01027', 100),
  defineStock('OIL', 'Oil India Limited', 'NSE_EQ|INE274J01014', 1400),
  defineStock('ONGC', 'Oil & Natural Gas Corporation Limited', 'NSE_EQ|INE213A01029', 2250),
  defineStock('PAGEIND', 'Page Industries Limited', 'NSE_EQ|INE761H01022', 20),
  defineStock('PATANJALI', 'Patanjali Foods Limited', 'NSE_EQ|INE619A01035', 1075),
  defineStock('PAYTM', 'One 97 Communications Limited (Paytm)', 'NSE_EQ|INE982J01020', 725),
  defineStock('PERSISTENT', 'Persistent Systems Limited', 'NSE_EQ|INE262H01021', 125),
  defineStock('PETRONET', 'Petronet LNG Limited', 'NSE_EQ|INE347G01014', 1900),
  defineStock('PFC', 'Power Finance Corporation Limited', 'NSE_EQ|INE134E01011', 1300),
  defineStock('PGEL', 'PG Electroplast Limited', 'NSE_EQ|INE457L01029', 950),
  defineStock('PHOENIXLTD', 'The Phoenix Mills Limited', 'NSE_EQ|INE211B01039', 350),
  defineStock('PIDILITIND', 'Pidilite Industries Limited', 'NSE_EQ|INE318A01026', 500),
  defineStock('PIIND', 'PI Industries Limited', 'NSE_EQ|INE603J01030', 175),
  defineStock('PNB', 'Punjab National Bank', 'NSE_EQ|INE160A01022', 8000),
  defineStock('PNBHOUSING', 'PNB Housing Finance Limited', 'NSE_EQ|INE572E01012', 650),
  defineStock('POLICYBZR', 'PB Fintech Limited (Policybazaar)', 'NSE_EQ|INE417T01026', 350),
  defineStock('POLYCAB', 'Polycab India Limited', 'NSE_EQ|INE455K01017', 125),
  defineStock('POWERGRID', 'Power Grid Corporation of India Limited', 'NSE_EQ|INE752E01010', 1900),
  defineStock('POWERINDIA', 'Hitachi Energy India Limited', 'NSE_EQ|INE07Y701011', 25),
  defineStock('PREMIERENE', 'Premier Energies Limited', 'NSE_EQ|INE0BS701011', 650),
  defineStock('PRESTIGE', 'Prestige Estates Projects Limited', 'NSE_EQ|INE811K01011', 450),
  defineStock('RADICO', 'Radico Khaitan Limited', 'NSE_EQ|INE944F01028', 150),
  defineStock('RBLBANK', 'RBL Bank Limited', 'NSE_EQ|INE976G01028', 3175),
  defineStock('RECLTD', 'REC Limited', 'NSE_EQ|INE020B01018', 1575),
  defineStock('RELIANCE', 'Reliance Industries Limited', 'NSE_EQ|INE002A01018', 500),
  defineStock('RVNL', 'Rail Vikas Nigam Limited', 'NSE_EQ|INE415G01027', 1925),
  defineStock('SAGILITY', 'Sagility India Limited', 'NSE_EQ|INE0W2G01015', 3000),
  defineStock('SAIL', 'Steel Authority of India Limited', 'NSE_EQ|INE114A01011', 4700),
  defineStock('SBICARD', 'SBI Cards and Payment Services Limited', 'NSE_EQ|INE018E01016', 800),
  defineStock('SBILIFE', 'SBI Life Insurance Company Limited', 'NSE_EQ|INE123W01016', 375),
  defineStock('SBIN', 'State Bank of India', 'NSE_EQ|INE062A01020', 750),
  defineStock('SHREECEM', 'Shree Cement Limited', 'NSE_EQ|INE070A01015', 25),
  defineStock('SHRIRAMFIN', 'Shriram Finance Limited', 'NSE_EQ|INE721A01047', 825),
  defineStock('SIEMENS', 'Siemens Limited', 'NSE_EQ|INE003A01024', 175),
  defineStock('SOLARINDS', 'Solar Industries India Limited', 'NSE_EQ|INE343H01029', 50),
  defineStock('SONACOMS', 'Sona BLW Precision Forgings Limited', 'NSE_EQ|INE073K01018', 1225),
  defineStock('SRF', 'SRF Limited', 'NSE_EQ|INE647A01010', 200),
  defineStock('SUNPHARMA', 'Sun Pharmaceutical Industries Limited', 'NSE_EQ|INE044A01036', 350),
  defineStock('SUPREMEIND', 'Supreme Industries Limited', 'NSE_EQ|INE195A01028', 175),
  defineStock('SUZLON', 'Suzlon Energy Limited', 'NSE_EQ|INE040H01021', 12700),
  defineStock('SWIGGY', 'Swiggy Limited', 'NSE_EQ|INE00H001014', 1825),
  defineStock('SYRMA', 'Syrma SGS Technology Limited', 'NSE_EQ|INE0DY501015', 1250),
  defineStock('TATACONSUM', 'Tata Consumer Products Limited', 'NSE_EQ|INE192A01025', 550),
  defineStock('TATAELXSI', 'Tata Elxsi Limited', 'NSE_EQ|INE670A01012', 125),
  defineStock('TATAPOWER', 'Tata Power Company Limited', 'NSE_EQ|INE245A01021', 1450),
  defineStock('TATASTEEL', 'Tata Steel Limited', 'NSE_EQ|INE081A01020', 2750),
  defineStock('TCS', 'Tata Consultancy Services Limited', 'NSE_EQ|INE467B01029', 225),
  defineStock('TECHM', 'Tech Mahindra Limited', 'NSE_EQ|INE669C01036', 600),
  defineStock('TIINDIA', 'Tube Investments of India Limited', 'NSE_EQ|INE974X01010', 200),
  defineStock('TITAN', 'Titan Company Limited', 'NSE_EQ|INE280A01028', 175),
  defineStock('TMPV', 'Tata Motors Limited (Passenger Vehicles)', 'NSE_EQ|INE155A01022', 1600),
  defineStock('TORNTPHARM', 'Torrent Pharmaceuticals Limited', 'NSE_EQ|INE685A01028', 125),
  defineStock('TRENT', 'Trent Limited', 'NSE_EQ|INE849A01020', 225),
  defineStock('TVSMOTOR', 'TVS Motor Company Limited', 'NSE_EQ|INE494B01023', 175),
  defineStock('UJJIVANSFB', 'Ujjivan Small Finance Bank Limited', 'NSE_EQ|INE551W01018', 15000),
  defineStock('ULTRACEMCO', 'UltraTech Cement Limited', 'NSE_EQ|INE481G01011', 50),
  defineStock('UNIONBANK', 'Union Bank of India', 'NSE_EQ|INE692A01016', 4425),
  defineStock('UNITDSPR', 'United Spirits Limited (Diageo)', 'NSE_EQ|INE854D01024', 400),
  defineStock('UNOMINDA', 'Uno Minda Limited', 'NSE_EQ|INE405E01023', 550),
  defineStock('UPL', 'UPL Limited', 'NSE_EQ|INE628A01036', 1355),
  defineStock('VBL', 'Varun Beverages Limited', 'NSE_EQ|INE200M01039', 1275),
  defineStock('VEDL', 'Vedanta Limited', 'NSE_EQ|INE205A01025', 1150),
  defineStock('VMM', 'Vishal Mega Mart Limited', 'NSE_EQ|INE01EA01019', 4850),
  defineStock('VOLTAS', 'Voltas Limited', 'NSE_EQ|INE226A01021', 375),
  defineStock('WAAREEENER', 'Waaree Energies Limited', 'NSE_EQ|INE377N01017', 175),
  defineStock('WIPRO', 'Wipro Limited', 'NSE_EQ|INE075A01022', 3000),
  defineStock('YESBANK', 'Yes Bank Limited', 'NSE_EQ|INE528G01035', 31100),
  defineStock('ZYDUSLIFE', 'Zydus Lifesciences Limited', 'NSE_EQ|INE010B01027', 900),
]);

export const STOCK_COUNT: number = MASTER_STOCKS.length;

export const ALL_STOCK_SYMBOLS: readonly string[] = Object.freeze(
  MASTER_STOCKS.map((s) => s.symbol)
);

/**
 * 2. O(1) FAST LOOKUP INDEXES (Symbol, Upstox Key, ISIN & Sector)
 */
export const STOCK_BY_SYMBOL: ReadonlyMap<string, MasterInstrument> = new Map(
  MASTER_STOCKS.map((s) => [s.symbol.toUpperCase(), s])
);

export const STOCK_BY_KEY: ReadonlyMap<string, MasterInstrument> = (() => {
  const map = new Map<string, MasterInstrument>();
  for (let i = 0; i < MASTER_STOCKS.length; i++) {
    const stock = MASTER_STOCKS[i];
    const pipeKey = stock.instrumentKey;
    const upperPipeKey = pipeKey.toUpperCase();
    const colonKey = pipeKey.replace('|', ':');
    const upperColonKey = colonKey.toUpperCase();

    map.set(pipeKey, stock);
    map.set(upperPipeKey, stock);
    map.set(colonKey, stock);
    map.set(upperColonKey, stock);

    const isinIdx = upperPipeKey.indexOf('|');
    if (isinIdx >= 0) {
      const isin = upperPipeKey.slice(isinIdx + 1);
      if (isin) {
        map.set(`BSE_EQ|${isin}`, stock);
        map.set(`BSE_EQ:${isin}`, stock);
      }
    }
  }
  return map;
})();

export const STOCK_BY_ISIN: ReadonlyMap<string, MasterInstrument> = (() => {
  const map = new Map<string, MasterInstrument>();
  for (let i = 0; i < MASTER_STOCKS.length; i++) {
    const stock = MASTER_STOCKS[i];
    const sep = stock.instrumentKey.indexOf('|');
    if (sep >= 0) {
      const isin = stock.instrumentKey.slice(sep + 1).toUpperCase().trim();
      if (isin) {
        map.set(isin, stock);
      }
    }
  }
  return map;
})();

const EMPTY_STOCK_LIST: readonly MasterInstrument[] = Object.freeze([]);

const STOCKS_BY_SECTOR_ID: ReadonlyMap<string, readonly MasterInstrument[]> =
  (() => {
    const buckets = new Map<string, MasterInstrument[]>();
    for (let i = 0; i < MASTER_STOCKS.length; i++) {
      const stock = MASTER_STOCKS[i];
      if (!stock.sectorId) continue;
      let list = buckets.get(stock.sectorId);
      if (!list) {
        list = [];
        buckets.set(stock.sectorId, list);
      }
      list.push(stock);
    }

    const frozenMap = new Map<string, readonly MasterInstrument[]>();
    buckets.forEach((list, secId) => {
      frozenMap.set(secId, Object.freeze(list));
    });
    return frozenMap;
  })();

const STOCK_ALIAS_MAP: Readonly<Record<string, string>> = Object.freeze({
  TATAMOTORS: 'TMPV',
  ZOMATO: 'ETERNAL',
  LTIM: 'LTM',
  'MCDOWELL-N': 'UNITDSPR',
  MOTHERSUMI: 'MOTHERSON',
});

/**
 * 3. EXPORTED LOOKUP HELPERS (Zero Synthetic Fallback)
 */
export function resolveStockSymbol(symbolOrKey: string): string | null {
  if (!symbolOrKey) return null;
  const trimmed = symbolOrKey.trim();
  if (!trimmed) return null;

  const upper = trimmed.toUpperCase();
  const byKey = STOCK_BY_KEY.get(trimmed) ?? STOCK_BY_KEY.get(upper);
  if (byKey) return byKey.symbol;

  const byIsin = STOCK_BY_ISIN.get(upper);
  if (byIsin) return byIsin.symbol;

  const cleaned = upper
    .replace(/^(NSE|BSE):/, '')
    .replace(/^(NSE_EQ|BSE_EQ)[|:]/, '')
    .replace(/\.(NS|BO)$/, '')
    .replace(/-(EQ|BE|BL|SM)$/, '')
    .trim();

  if (STOCK_BY_SYMBOL.has(cleaned)) return cleaned;
  if (STOCK_BY_ISIN.has(cleaned)) return STOCK_BY_ISIN.get(cleaned)!.symbol;

  const aliased = STOCK_ALIAS_MAP[cleaned];
  if (aliased && STOCK_BY_SYMBOL.has(aliased)) return aliased;

  return null;
}

export function getStockBySymbol(symbol: string): MasterInstrument | undefined {
  const canonical = resolveStockSymbol(symbol);
  return canonical ? STOCK_BY_SYMBOL.get(canonical) : undefined;
}

export function getStockByKey(
  instrumentKey: string
): MasterInstrument | undefined {
  if (!instrumentKey) return undefined;
  const trimmed = instrumentKey.trim();
  return (
    STOCK_BY_KEY.get(trimmed) ??
    STOCK_BY_KEY.get(trimmed.toUpperCase()) ??
    STOCK_BY_ISIN.get(trimmed.toUpperCase())
  );
}

export function getStockByIsin(isin: string): MasterInstrument | undefined {
  if (!isin) return undefined;
  return STOCK_BY_ISIN.get(isin.trim().toUpperCase());
}

export function isStockSymbol(symbol: string): boolean {
  return resolveStockSymbol(symbol) !== null;
}

export function getStockLotSize(symbol: string): number {
  return getStockBySymbol(symbol)?.lot ?? 1;
}

/**
 * Returns ONLY verified Upstox NSE_EQ|<ISIN> keys.
 * Returns null for unknown symbols instead of fabricating invalid keys.
 */
export function getStockInstrumentKey(symbolOrKey: string): string | null {
  return getStockBySymbol(symbolOrKey)?.instrumentKey ?? null;
}

export function getAllStockSymbols(): readonly string[] {
  return ALL_STOCK_SYMBOLS;
}

/**
 * O(1) zero-allocation lookup returning all MasterInstrument records in a sector.
 */
export function getStocksBySectorId(
  sectorOrThemeId: string
): readonly MasterInstrument[] {
  const canonicalId = resolveCanonicalSectorId(sectorOrThemeId);
  if (!canonicalId) return EMPTY_STOCK_LIST;
  return STOCKS_BY_SECTOR_ID.get(canonicalId) ?? EMPTY_STOCK_LIST;
}