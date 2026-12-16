/**
 * ============================================================================
 * FILE: server/INSTRUMENTS_DATA.mjs
 * STEP 02/16 — MASTER F&O INSTRUMENTS UNIVERSE (220 STOCKS + 28 INDICES)
 * ============================================================================
 * Single Responsibility: Master static dataset of all 220 active NSE F&O
 * stocks, 6 core benchmark indices, and 22 official NSE sectoral indices.
 * Provides pre-indexed O(1) Map lookups and immutable Object.freeze protection.
 *
 * 100% Spot & Real Option Chain only. Zero Futures data. Zero fake instruments.
 * Total Universe: 220 Stocks + 28 Indices = 248 Tracked Instruments.
 * ============================================================================
 */

function defineInstrument(symbol, name, instrumentKey, isIndex = false) {
  return Object.freeze({
    symbol,
    name,
    instrumentKey,
    isIndex,
  });
}

// 1. CORE BENCHMARK INDICES (6)
export const TRACKED_INDICES = Object.freeze([
  defineInstrument('NIFTY', 'Nifty 50', 'NSE_INDEX|Nifty 50', true),
  defineInstrument('BANKNIFTY', 'Bank Nifty', 'NSE_INDEX|Nifty Bank', true),
  defineInstrument('FINNIFTY', 'Nifty Fin Service', 'NSE_INDEX|Nifty Fin Service', true),
  defineInstrument('MIDCPNIFTY', 'Nifty Midcap Select', 'NSE_INDEX|NIFTY MID SELECT', true),
  defineInstrument('SENSEX', 'Sensex', 'BSE_INDEX|SENSEX', true),
  defineInstrument('INDIAVIX', 'India VIX', 'NSE_INDEX|India VIX', true),
]);

// 2. OFFICIAL NSE SECTORAL BENCHMARK INDICES (22)
export const TRACKED_SECTOR_INDICES = Object.freeze([
  defineInstrument('NIFTY_MEDIA', 'Nifty Media', 'NSE_INDEX|Nifty Media', true),
  defineInstrument('NIFTY_REALTY', 'Nifty Realty', 'NSE_INDEX|Nifty Realty', true),
  defineInstrument('NIFTY_DEFENCE', 'Nifty India Defence', 'NSE_INDEX|Nifty Ind Defence', true),
  defineInstrument('NIFTY_PVT_BANK', 'Nifty Pvt Bank', 'NSE_INDEX|Nifty Pvt Bank', true),
  defineInstrument('NIFTY_PSU_BANK', 'Nifty PSU Bank', 'NSE_INDEX|Nifty PSU Bank', true),
  defineInstrument('NIFTY_AUTO', 'Nifty Auto', 'NSE_INDEX|Nifty Auto', true),
  defineInstrument('NIFTY_OIL_GAS', 'Nifty Oil & Gas', 'NSE_INDEX|NIFTY OIL AND GAS', true),
  defineInstrument('NIFTY_ENERGY', 'Nifty Energy', 'NSE_INDEX|Nifty Energy', true),
  defineInstrument('NIFTY_PSE', 'Nifty PSE', 'NSE_INDEX|Nifty PSE', true),
  defineInstrument('NIFTY_IT', 'Nifty IT', 'NSE_INDEX|Nifty IT', true),
  defineInstrument('NIFTY_FIN_SERVICE', 'Nifty Fin Service', 'NSE_INDEX|Nifty Fin Service', true),
  defineInstrument('NIFTY_HEALTHCARE', 'Nifty Healthcare', 'NSE_INDEX|NIFTY HEALTHCARE', true),
  defineInstrument('NIFTY_PHARMA', 'Nifty Pharma', 'NSE_INDEX|Nifty Pharma', true),
  defineInstrument('NIFTY_METAL', 'Nifty Metal', 'NSE_INDEX|Nifty Metal', true),
  defineInstrument('NIFTY_CONSR_DURBL', 'Nifty Cons Durbl', 'NSE_INDEX|NIFTY CONSR DURBL', true),
  defineInstrument('NIFTY_CONSUMPTION', 'Nifty Consumption', 'NSE_INDEX|Nifty Consumption', true),
  defineInstrument('NIFTY_FMCG', 'Nifty FMCG', 'NSE_INDEX|Nifty FMCG', true),
  defineInstrument('NIFTY_SERVICES', 'Nifty Services', 'NSE_INDEX|Nifty Serv Sector', true),
  defineInstrument('NIFTY_INDIA_MFG', 'Nifty India Mfg', 'NSE_INDEX|NIFTY INDIA MFG', true),
  defineInstrument('NIFTY_COMMODITIES', 'Nifty Commodities', 'NSE_INDEX|Nifty Commodities', true),
  defineInstrument('NIFTY_FINSRV_25_50', 'Nifty FinSrv25/50', 'NSE_INDEX|Nifty FinSrv25 50', true),
  defineInstrument('NIFTY_INFRA', 'Nifty Infra', 'NSE_INDEX|Nifty Infra', true),
]);

// 3. COMPLETE ACTIVE NSE F&O STOCKS (EXACTLY 220 VALIDATED CONSTITUENTS)
export const TRACKED_STOCKS = Object.freeze([
  defineInstrument('360ONE', '360 ONE WAM Limited', 'NSE_EQ|INE466L01038'),
  defineInstrument('ABB', 'ABB India Limited', 'NSE_EQ|INE117A01022'),
  defineInstrument('ABCAPITAL', 'Aditya Birla Capital Limited', 'NSE_EQ|INE674K01013'),
  defineInstrument('ADANIENSOL', 'Adani Energy Solutions Limited', 'NSE_EQ|INE931S01010'),
  defineInstrument('ADANIENT', 'Adani Enterprises Limited', 'NSE_EQ|INE423A01024'),
  defineInstrument('ADANIGREEN', 'Adani Green Energy Limited', 'NSE_EQ|INE364U01010'),
  defineInstrument('ADANIPORTS', 'Adani Ports and Special Economic Zone Limited', 'NSE_EQ|INE742F01042'),
  defineInstrument('ADANIPOWER', 'Adani Power Limited', 'NSE_EQ|INE814H01029'),
  defineInstrument('ALKEM', 'Alkem Laboratories Limited', 'NSE_EQ|INE540L01014'),
  defineInstrument('AMBER', 'Amber Enterprises India Limited', 'NSE_EQ|INE371P01015'),
  defineInstrument('AMBUJACEM', 'Ambuja Cements Limited', 'NSE_EQ|INE079A01024'),
  defineInstrument('ANANDRATHI', 'Anand Rathi Wealth Limited', 'NSE_EQ|INE463V01026'),
  defineInstrument('ANGELONE', 'Angel One Limited', 'NSE_EQ|INE732I01021'),
  defineInstrument('APLAPOLLO', 'APL Apollo Tubes Limited', 'NSE_EQ|INE702C01027'),
  defineInstrument('APOLLOHOSP', 'Apollo Hospitals Enterprise Limited', 'NSE_EQ|INE437A01024'),
  defineInstrument('ASHOKLEY', 'Ashok Leyland Limited', 'NSE_EQ|INE208A01029'),
  defineInstrument('ASIANPAINT', 'Asian Paints Limited', 'NSE_EQ|INE021A01026'),
  defineInstrument('ASTRAL', 'Astral Limited', 'NSE_EQ|INE006I01046'),
  defineInstrument('ATHERENERG', 'Ather Energy Limited', 'NSE_EQ|INE0LEZ01016'),
  defineInstrument('AUBANK', 'AU Small Finance Bank Limited', 'NSE_EQ|INE949L01017'),
  defineInstrument('AUROPHARMA', 'Aurobindo Pharma Limited', 'NSE_EQ|INE406A01037'),
  defineInstrument('AXISBANK', 'Axis Bank Limited', 'NSE_EQ|INE238A01034'),
  defineInstrument('BAJAJ-AUTO', 'Bajaj Auto Limited', 'NSE_EQ|INE917I01010'),
  defineInstrument('BAJAJFINSV', 'Bajaj Finserv Limited', 'NSE_EQ|INE918I01026'),
  defineInstrument('BAJAJHLDNG', 'Bajaj Holdings & Investment Limited', 'NSE_EQ|INE118A01012'),
  defineInstrument('BAJFINANCE', 'Bajaj Finance Limited', 'NSE_EQ|INE296A01032'),
  defineInstrument('BANDHANBNK', 'Bandhan Bank Limited', 'NSE_EQ|INE545U01014'),
  defineInstrument('BANKBARODA', 'Bank of Baroda', 'NSE_EQ|INE028A01039'),
  defineInstrument('BANKINDIA', 'Bank of India', 'NSE_EQ|INE084A01016'),
  defineInstrument('BDL', 'Bharat Dynamics Limited', 'NSE_EQ|INE171Z01026'),
  defineInstrument('BEL', 'Bharat Electronics Limited', 'NSE_EQ|INE263A01024'),
  defineInstrument('BHARATFORG', 'Bharat Forge Limited', 'NSE_EQ|INE465A01025'),
  defineInstrument('BHARTIARTL', 'Bharti Airtel Limited', 'NSE_EQ|INE397D01024'),
  defineInstrument('BHEL', 'Bharat Heavy Electricals Limited', 'NSE_EQ|INE257A01026'),
  defineInstrument('BIOCON', 'Biocon Limited', 'NSE_EQ|INE376G01013'),
  defineInstrument('BLUESTARCO', 'Blue Star Limited', 'NSE_EQ|INE472A01039'),
  defineInstrument('BOSCHLTD', 'Bosch Limited', 'NSE_EQ|INE323A01026'),
  defineInstrument('BPCL', 'Bharat Petroleum Corporation Limited', 'NSE_EQ|INE029A01011'),
  defineInstrument('BRITANNIA', 'Britannia Industries Limited', 'NSE_EQ|INE216A01030'),
  defineInstrument('BSE', 'BSE Limited', 'NSE_EQ|INE118H01025'),
  defineInstrument('CAMS', 'Computer Age Management Services Limited', 'NSE_EQ|INE596I01020'),
  defineInstrument('CANBK', 'Canara Bank', 'NSE_EQ|INE476A01022'),
  defineInstrument('CDSL', 'Central Depository Services (India) Limited', 'NSE_EQ|INE736A01011'),
  defineInstrument('CGPOWER', 'CG Power and Industrial Solutions Limited', 'NSE_EQ|INE067A01029'),
  defineInstrument('CHOLAFIN', 'Cholamandalam Investment and Finance Company Limited', 'NSE_EQ|INE121A01024'),
  defineInstrument('CIPLA', 'Cipla Limited', 'NSE_EQ|INE059A01026'),
  defineInstrument('COALINDIA', 'Coal India Limited', 'NSE_EQ|INE522F01014'),
  defineInstrument('COCHINSHIP', 'Cochin Shipyard Limited', 'NSE_EQ|INE704P01025'),
  defineInstrument('COFORGE', 'Coforge Limited', 'NSE_EQ|INE591G01025'),
  defineInstrument('COLPAL', 'Colgate-Palmolive (India) Limited', 'NSE_EQ|INE259A01022'),
  defineInstrument('CONCOR', 'Container Corporation of India Limited', 'NSE_EQ|INE111A01025'),
  defineInstrument('COROMANDEL', 'Coromandel International Limited', 'NSE_EQ|INE169A01031'),
  defineInstrument('CROMPTON', 'Crompton Greaves Consumer Electricals Limited', 'NSE_EQ|INE299U01018'),
  defineInstrument('CUB', 'City Union Bank Limited', 'NSE_EQ|INE491A01021'),
  defineInstrument('CUMMINSIND', 'Cummins India Limited', 'NSE_EQ|INE298A01020'),
  defineInstrument('DABUR', 'Dabur India Limited', 'NSE_EQ|INE016A01026'),
  defineInstrument('DALBHARAT', 'Dalmia Bharat Limited', 'NSE_EQ|INE00R701025'),
  defineInstrument('DATAPATTNS', 'Data Patterns (India) Limited', 'NSE_EQ|INE0IX101010'),
  defineInstrument('DELHIVERY', 'Delhivery Limited', 'NSE_EQ|INE148O01028'),
  defineInstrument('DIVISLAB', "Divi's Laboratories Limited", 'NSE_EQ|INE361B01024'),
  defineInstrument('DIXON', 'Dixon Technologies (India) Limited', 'NSE_EQ|INE935N01020'),
  defineInstrument('DLF', 'DLF Limited', 'NSE_EQ|INE271C01023'),
  defineInstrument('DMART', 'Avenue Supermarts Limited', 'NSE_EQ|INE192R01011'),
  defineInstrument('DRREDDY', "Dr. Reddy's Laboratories Limited", 'NSE_EQ|INE089A01031'),
  defineInstrument('EICHERMOT', 'Eicher Motors Limited', 'NSE_EQ|INE066A01021'),
  defineInstrument('ENRIN', 'Siemens Energy India Limited', 'NSE_EQ|INE1NPP01017'),
  defineInstrument('ETERNAL', 'Eternal Limited (Zomato)', 'NSE_EQ|INE758T01015'),
  defineInstrument('FEDERALBNK', 'The Federal Bank Limited', 'NSE_EQ|INE171A01029'),
  defineInstrument('FORCEMOT', 'Force Motors Limited', 'NSE_EQ|INE451A01017'),
  defineInstrument('FORTIS', 'Fortis Healthcare Limited', 'NSE_EQ|INE061F01013'),
  defineInstrument('GAIL', 'GAIL (India) Limited', 'NSE_EQ|INE129A01019'),
  defineInstrument('GLENMARK', 'Glenmark Pharmaceuticals Limited', 'NSE_EQ|INE935A01035'),
  defineInstrument('GMRAIRPORT', 'GMR Airports Infrastructure Limited', 'NSE_EQ|INE776C01039'),
  defineInstrument('GODFRYPHLP', 'Godfrey Phillips India Limited', 'NSE_EQ|INE260B01028'),
  defineInstrument('GODREJCP', 'Godrej Consumer Products Limited', 'NSE_EQ|INE102D01028'),
  defineInstrument('GODREJPROP', 'Godrej Properties Limited', 'NSE_EQ|INE484J01027'),
  defineInstrument('GRASIM', 'Grasim Industries Limited', 'NSE_EQ|INE047A01021'),
  defineInstrument('GVT&D', 'GE Vernova T&D India Limited', 'NSE_EQ|INE200A01026'),
  defineInstrument('HAL', 'Hindustan Aeronautics Limited', 'NSE_EQ|INE066F01020'),
  defineInstrument('HAVELLS', 'Havells India Limited', 'NSE_EQ|INE176B01034'),
  defineInstrument('HCLTECH', 'HCL Technologies Limited', 'NSE_EQ|INE860A01027'),
  defineInstrument('HDFCAMC', 'HDFC Asset Management Company Limited', 'NSE_EQ|INE127D01025'),
  defineInstrument('HDFCBANK', 'HDFC Bank Limited', 'NSE_EQ|INE040A01034'),
  defineInstrument('HDFCLIFE', 'HDFC Life Insurance Company Limited', 'NSE_EQ|INE795G01014'),
  defineInstrument('HEROMOTOCO', 'Hero MotoCorp Limited', 'NSE_EQ|INE158A01026'),
  defineInstrument('HINDALCO', 'Hindalco Industries Limited', 'NSE_EQ|INE038A01020'),
  defineInstrument('HINDPETRO', 'Hindustan Petroleum Corporation Limited', 'NSE_EQ|INE094A01015'),
  defineInstrument('HINDUNILVR', 'Hindustan Unilever Limited', 'NSE_EQ|INE030A01027'),
  defineInstrument('HINDZINC', 'Hindustan Zinc Limited', 'NSE_EQ|INE267A01025'),
  defineInstrument('HYUNDAI', 'Hyundai Motor India Limited', 'NSE_EQ|INE0V6F01027'),
  defineInstrument('ICICIBANK', 'ICICI Bank Limited', 'NSE_EQ|INE090A01021'),
  defineInstrument('ICICIGI', 'ICICI Lombard General Insurance Company Limited', 'NSE_EQ|INE765G01017'),
  defineInstrument('ICICIPRULI', 'ICICI Prudential Life Insurance Company Limited', 'NSE_EQ|INE726G01019'),
  defineInstrument('IDEA', 'Vodafone Idea Limited', 'NSE_EQ|INE669E01016'),
  defineInstrument('IDFCFIRSTB', 'IDFC FIRST Bank Limited', 'NSE_EQ|INE092T01019'),
  defineInstrument('IEX', 'Indian Energy Exchange Limited', 'NSE_EQ|INE022Q01020'),
  defineInstrument('INDHOTEL', 'The Indian Hotels Company Limited', 'NSE_EQ|INE053A01029'),
  defineInstrument('INDIANB', 'Indian Bank', 'NSE_EQ|INE562A01011'),
  defineInstrument('INDIGO', 'InterGlobe Aviation Limited', 'NSE_EQ|INE646L01027'),
  defineInstrument('INDUSINDBK', 'IndusInd Bank Limited', 'NSE_EQ|INE095A01012'),
  defineInstrument('INDUSTOWER', 'Indus Towers Limited', 'NSE_EQ|INE121J01017'),
  defineInstrument('INFY', 'Infosys Limited', 'NSE_EQ|INE009A01021'),
  defineInstrument('INOXWIND', 'Inox Wind Limited', 'NSE_EQ|INE066P01011'),
  defineInstrument('IOC', 'Indian Oil Corporation Limited', 'NSE_EQ|INE242A01010'),
  defineInstrument('IREDA', 'Indian Renewable Energy Development Agency Limited', 'NSE_EQ|INE202E01016'),
  defineInstrument('IRFC', 'Indian Railway Finance Corporation Limited', 'NSE_EQ|INE053F01010'),
  defineInstrument('ITC', 'ITC Limited', 'NSE_EQ|INE154A01025'),
  defineInstrument('JINDALSTEL', 'Jindal Steel & Power Limited', 'NSE_EQ|INE749A01030'),
  defineInstrument('JIOFIN', 'Jio Financial Services Limited', 'NSE_EQ|INE758E01017'),
  defineInstrument('JSWENERGY', 'JSW Energy Limited', 'NSE_EQ|INE121E01018'),
  defineInstrument('JSWSTEEL', 'JSW Steel Limited', 'NSE_EQ|INE019A01038'),
  defineInstrument('JUBLFOOD', 'Jubilant FoodWorks Limited', 'NSE_EQ|INE797F01020'),
  defineInstrument('KALYANKJIL', 'Kalyan Jewellers India Limited', 'NSE_EQ|INE303R01014'),
  defineInstrument('KARURVYSYA', 'The Karur Vysya Bank Limited', 'NSE_EQ|INE036D01028'),
  defineInstrument('KAYNES', 'Kaynes Technology India Limited', 'NSE_EQ|INE918Z01012'),
  defineInstrument('KEI', 'KEI Industries Limited', 'NSE_EQ|INE878B01027'),
  defineInstrument('KFINTECH', 'KFin Technologies Limited', 'NSE_EQ|INE138Y01010'),
  defineInstrument('KOTAKBANK', 'Kotak Mahindra Bank Limited', 'NSE_EQ|INE237A01036'),
  defineInstrument('KPITTECH', 'KPIT Technologies Limited', 'NSE_EQ|INE04I401011'),
  defineInstrument('LAURUSLABS', 'Laurus Labs Limited', 'NSE_EQ|INE947Q01028'),
  defineInstrument('LICHSGFIN', 'LIC Housing Finance Limited', 'NSE_EQ|INE115A01026'),
  defineInstrument('LICI', 'Life Insurance Corporation of India', 'NSE_EQ|INE0J1Y01017'),
  defineInstrument('LODHA', 'Macrotech Developers Limited (Lodha)', 'NSE_EQ|INE670K01029'),
  defineInstrument('LT', 'Larsen & Toubro Limited', 'NSE_EQ|INE018A01030'),
  defineInstrument('LTF', 'L&T Finance Limited', 'NSE_EQ|INE498L01015'),
  defineInstrument('LTM', 'LTIMindtree Limited', 'NSE_EQ|INE214T01019'),
  defineInstrument('LUPIN', 'Lupin Limited', 'NSE_EQ|INE326A01037'),
  defineInstrument('M&M', 'Mahindra & Mahindra Limited', 'NSE_EQ|INE101A01026'),
  defineInstrument('MAHABANK', 'Bank of Maharashtra', 'NSE_EQ|INE457A01014'),
  defineInstrument('MANAPPURAM', 'Manappuram Finance Limited', 'NSE_EQ|INE522D01027'),
  defineInstrument('MANKIND', 'Mankind Pharma Limited', 'NSE_EQ|INE634S01028'),
  defineInstrument('MARICO', 'Marico Limited', 'NSE_EQ|INE196A01026'),
  defineInstrument('MARUTI', 'Maruti Suzuki India Limited', 'NSE_EQ|INE585B01010'),
  defineInstrument('MAXHEALTH', 'Max Healthcare Institute Limited', 'NSE_EQ|INE027H01010'),
  defineInstrument('MAZDOCK', 'Mazagon Dock Shipbuilders Limited', 'NSE_EQ|INE249Z01020'),
  defineInstrument('MCX', 'Multi Commodity Exchange of India Limited', 'NSE_EQ|INE745G01043'),
  defineInstrument('MFSL', 'Max Financial Services Limited', 'NSE_EQ|INE180A01020'),
  defineInstrument('MOTHERSON', 'Samvardhana Motherson International Limited', 'NSE_EQ|INE775A01035'),
  defineInstrument('MOTILALOFS', 'Motilal Oswal Financial Services Limited', 'NSE_EQ|INE338I01027'),
  defineInstrument('MPHASIS', 'Mphasis Limited', 'NSE_EQ|INE356A01018'),
  defineInstrument('MUTHOOTFIN', 'Muthoot Finance Limited', 'NSE_EQ|INE414G01012'),
  defineInstrument('NAM-INDIA', 'Nippon Life India Asset Management Limited', 'NSE_EQ|INE298J01013'),
  defineInstrument('NATIONALUM', 'National Aluminium Company Limited', 'NSE_EQ|INE139A01034'),
  defineInstrument('NAUKRI', 'Info Edge (India) Limited', 'NSE_EQ|INE663F01032'),
  defineInstrument('NAVINFLUOR', 'Navin Fluorine International Limited', 'NSE_EQ|INE048G01026'),
  defineInstrument('NBCC', 'NBCC (India) Limited', 'NSE_EQ|INE095N01031'),
  defineInstrument('NESTLEIND', 'Nestle India Limited', 'NSE_EQ|INE239A01024'),
  defineInstrument('NHPC', 'NHPC Limited', 'NSE_EQ|INE848E01016'),
  defineInstrument('NMDC', 'NMDC Limited', 'NSE_EQ|INE584A01023'),
  defineInstrument('NTPC', 'NTPC Limited', 'NSE_EQ|INE733E01010'),
  defineInstrument('NYKAA', 'FSN E-Commerce Ventures Limited (Nykaa)', 'NSE_EQ|INE388Y01029'),
  defineInstrument('OBEROIRLTY', 'Oberoi Realty Limited', 'NSE_EQ|INE093I01010'),
  defineInstrument('OFSS', 'Oracle Financial Services Software Limited', 'NSE_EQ|INE881D01027'),
  defineInstrument('OIL', 'Oil India Limited', 'NSE_EQ|INE274J01014'),
  defineInstrument('ONGC', 'Oil & Natural Gas Corporation Limited', 'NSE_EQ|INE213A01029'),
  defineInstrument('PAGEIND', 'Page Industries Limited', 'NSE_EQ|INE761H01022'),
  defineInstrument('PATANJALI', 'Patanjali Foods Limited', 'NSE_EQ|INE619A01035'),
  defineInstrument('PAYTM', 'One 97 Communications Limited (Paytm)', 'NSE_EQ|INE982J01020'),
  defineInstrument('PERSISTENT', 'Persistent Systems Limited', 'NSE_EQ|INE262H01021'),
  defineInstrument('PETRONET', 'Petronet LNG Limited', 'NSE_EQ|INE347G01014'),
  defineInstrument('PFC', 'Power Finance Corporation Limited', 'NSE_EQ|INE134E01011'),
  defineInstrument('PGEL', 'PG Electroplast Limited', 'NSE_EQ|INE457L01029'),
  defineInstrument('PHOENIXLTD', 'The Phoenix Mills Limited', 'NSE_EQ|INE211B01039'),
  defineInstrument('PIDILITIND', 'Pidilite Industries Limited', 'NSE_EQ|INE318A01026'),
  defineInstrument('PIIND', 'PI Industries Limited', 'NSE_EQ|INE603J01030'),
  defineInstrument('PNB', 'Punjab National Bank', 'NSE_EQ|INE160A01022'),
  defineInstrument('PNBHOUSING', 'PNB Housing Finance Limited', 'NSE_EQ|INE572E01012'),
  defineInstrument('POLICYBZR', 'PB Fintech Limited (Policybazaar)', 'NSE_EQ|INE417T01026'),
  defineInstrument('POLYCAB', 'Polycab India Limited', 'NSE_EQ|INE455K01017'),
  defineInstrument('POWERGRID', 'Power Grid Corporation of India Limited', 'NSE_EQ|INE752E01010'),
  defineInstrument('POWERINDIA', 'Hitachi Energy India Limited', 'NSE_EQ|INE07Y701011'),
  defineInstrument('PREMIERENE', 'Premier Energies Limited', 'NSE_EQ|INE0BS701011'),
  defineInstrument('PRESTIGE', 'Prestige Estates Projects Limited', 'NSE_EQ|INE811K01011'),
  defineInstrument('RADICO', 'Radico Khaitan Limited', 'NSE_EQ|INE944F01028'),
  defineInstrument('RBLBANK', 'RBL Bank Limited', 'NSE_EQ|INE976G01028'),
  defineInstrument('RECLTD', 'REC Limited', 'NSE_EQ|INE020B01018'),
  defineInstrument('RELIANCE', 'Reliance Industries Limited', 'NSE_EQ|INE002A01018'),
  defineInstrument('RVNL', 'Rail Vikas Nigam Limited', 'NSE_EQ|INE415G01027'),
  defineInstrument('SAGILITY', 'Sagility India Limited', 'NSE_EQ|INE0W2G01015'),
  defineInstrument('SAIL', 'Steel Authority of India Limited', 'NSE_EQ|INE114A01011'),
  defineInstrument('SBICARD', 'SBI Cards and Payment Services Limited', 'NSE_EQ|INE018E01016'),
  defineInstrument('SBILIFE', 'SBI Life Insurance Company Limited', 'NSE_EQ|INE123W01016'),
  defineInstrument('SBIN', 'State Bank of India', 'NSE_EQ|INE062A01020'),
  defineInstrument('SHREECEM', 'Shree Cement Limited', 'NSE_EQ|INE070A01015'),
  defineInstrument('SHRIRAMFIN', 'Shriram Finance Limited', 'NSE_EQ|INE721A01047'),
  defineInstrument('SIEMENS', 'Siemens Limited', 'NSE_EQ|INE003A01024'),
  defineInstrument('SOLARINDS', 'Solar Industries India Limited', 'NSE_EQ|INE343H01029'),
  defineInstrument('SONACOMS', 'Sona BLW Precision Forgings Limited', 'NSE_EQ|INE073K01018'),
  defineInstrument('SRF', 'SRF Limited', 'NSE_EQ|INE647A01010'),
  defineInstrument('SUNPHARMA', 'Sun Pharmaceutical Industries Limited', 'NSE_EQ|INE044A01036'),
  defineInstrument('SUPREMEIND', 'Supreme Industries Limited', 'NSE_EQ|INE195A01028'),
  defineInstrument('SUZLON', 'Suzlon Energy Limited', 'NSE_EQ|INE040H01021'),
  defineInstrument('SWIGGY', 'Swiggy Limited', 'NSE_EQ|INE00H001014'),
  defineInstrument('SYRMA', 'Syrma SGS Technology Limited', 'NSE_EQ|INE0DY501015'),
  defineInstrument('TATACONSUM', 'Tata Consumer Products Limited', 'NSE_EQ|INE192A01025'),
  defineInstrument('TATAELXSI', 'Tata Elxsi Limited', 'NSE_EQ|INE670A01012'),
  defineInstrument('TATAPOWER', 'Tata Power Company Limited', 'NSE_EQ|INE245A01021'),
  defineInstrument('TATASTEEL', 'Tata Steel Limited', 'NSE_EQ|INE081A01020'),
  defineInstrument('TCS', 'Tata Consultancy Services Limited', 'NSE_EQ|INE467B01029'),
  defineInstrument('TECHM', 'Tech Mahindra Limited', 'NSE_EQ|INE669C01036'),
  defineInstrument('TIINDIA', 'Tube Investments of India Limited', 'NSE_EQ|INE974X01010'),
  defineInstrument('TITAN', 'Titan Company Limited', 'NSE_EQ|INE280A01028'),
  defineInstrument('TMPV', 'Tata Motors Limited (Passenger Vehicles)', 'NSE_EQ|INE155A01022'),
  defineInstrument('TORNTPHARM', 'Torrent Pharmaceuticals Limited', 'NSE_EQ|INE685A01028'),
  defineInstrument('TRENT', 'Trent Limited', 'NSE_EQ|INE849A01020'),
  defineInstrument('TVSMOTOR', 'TVS Motor Company Limited', 'NSE_EQ|INE494B01023'),
  defineInstrument('UJJIVANSFB', 'Ujjivan Small Finance Bank Limited', 'NSE_EQ|INE551W01018'),
  defineInstrument('ULTRACEMCO', 'UltraTech Cement Limited', 'NSE_EQ|INE481G01011'),
  defineInstrument('UNIONBANK', 'Union Bank of India', 'NSE_EQ|INE692A01016'),
  defineInstrument('UNITDSPR', 'United Spirits Limited (Diageo)', 'NSE_EQ|INE854D01024'),
  defineInstrument('UNOMINDA', 'Uno Minda Limited', 'NSE_EQ|INE405E01023'),
  defineInstrument('UPL', 'UPL Limited', 'NSE_EQ|INE628A01036'),
  defineInstrument('VBL', 'Varun Beverages Limited', 'NSE_EQ|INE200M01039'),
  defineInstrument('VEDL', 'Vedanta Limited', 'NSE_EQ|INE205A01025'),
  defineInstrument('VMM', 'Vishal Mega Mart Limited', 'NSE_EQ|INE01EA01019'),
  defineInstrument('VOLTAS', 'Voltas Limited', 'NSE_EQ|INE226A01021'),
  defineInstrument('WAAREEENER', 'Waaree Energies Limited', 'NSE_EQ|INE377N01017'),
  defineInstrument('WIPRO', 'Wipro Limited', 'NSE_EQ|INE075A01022'),
  defineInstrument('YESBANK', 'Yes Bank Limited', 'NSE_EQ|INE528G01035'),
  defineInstrument('ZYDUSLIFE', 'Zydus Lifesciences Limited', 'NSE_EQ|INE010B01027'),
]);

// 4. COMBINED MASTER INSTRUMENTS LIST (248)
export const ALL_INSTRUMENTS = Object.freeze([
  ...TRACKED_INDICES,
  ...TRACKED_SECTOR_INDICES,
  ...TRACKED_STOCKS,
]);

// 5. PRE-INDEXED O(1) LOOKUP DICTIONARIES
const BY_SYMBOL_MAP = new Map();
const BY_KEY_MAP = new Map();

for (let i = 0; i < ALL_INSTRUMENTS.length; i++) {
  const item = ALL_INSTRUMENTS[i];
  BY_SYMBOL_MAP.set(item.symbol.toUpperCase().trim(), item);

  const rawKey = item.instrumentKey;
  const upperKey = rawKey.toUpperCase();
  const colonKey = rawKey.replace('|', ':');
  const upperColonKey = colonKey.toUpperCase();

  BY_KEY_MAP.set(rawKey, item);
  BY_KEY_MAP.set(upperKey, item);
  BY_KEY_MAP.set(colonKey, item);
  BY_KEY_MAP.set(upperColonKey, item);
}

// Common Display / Demerger Aliases
const ALIAS_MAP = Object.freeze({
  'NIFTY 50': 'NIFTY',
  NIFTY50: 'NIFTY',
  'BANK NIFTY': 'BANKNIFTY',
  'NIFTY BANK': 'BANKNIFTY',
  'FIN NIFTY': 'FINNIFTY',
  'NIFTY FIN SERVICE': 'FINNIFTY',
  'MIDCAP NIFTY': 'MIDCPNIFTY',
  'NIFTY MID SELECT': 'MIDCPNIFTY',
  'BSE SENSEX': 'SENSEX',
  'INDIA VIX': 'INDIAVIX',
  TATAMOTORS: 'TMPV',
  ZOMATO: 'ETERNAL',
  LTIM: 'LTM',
  'MCDOWELL-N': 'UNITDSPR',
  MOTHERSUMI: 'MOTHERSON',
});

/**
 * Resolves any raw query, alias, or broker instrument key to its canonical symbol.
 */
export function resolveInstrumentSymbol(query) {
  if (!query || typeof query !== 'string') return null;
  const trimmed = query.trim();
  if (!trimmed) return null;

  const upper = trimmed.toUpperCase();
  if (BY_SYMBOL_MAP.has(upper)) return upper;
  if (ALIAS_MAP[upper]) return ALIAS_MAP[upper];

  const byKey = BY_KEY_MAP.get(trimmed) || BY_KEY_MAP.get(upper);
  if (byKey) return byKey.symbol;

  const cleaned = upper
    .replace(/^(NSE|BSE):/, '')
    .replace(/^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX)[|:]/, '')
    .replace(/\.(NS|BO)$/, '')
    .replace(/-(EQ|BE|BL|SM)$/, '')
    .trim();

  if (BY_SYMBOL_MAP.has(cleaned)) return cleaned;
  if (ALIAS_MAP[cleaned]) return ALIAS_MAP[cleaned];

  return null;
}

/**
 * O(1) Instrument lookup returning a frozen instrument definition.
 */
export function getInstrument(symbolOrKey) {
  const sym = resolveInstrumentSymbol(symbolOrKey);
  if (sym) return BY_SYMBOL_MAP.get(sym);
  const trimmed = (symbolOrKey || '').trim();
  return BY_KEY_MAP.get(trimmed) || BY_KEY_MAP.get(trimmed.toUpperCase());
}

/**
 * Resolves verified Upstox instrument key in O(1).
 */
export function resolveInstrumentKey(symbolOrKey) {
  return getInstrument(symbolOrKey)?.instrumentKey || null;
}

/**
 * Check if symbol belongs to the benchmark or sectoral indices.
 */
export function isIndexSymbol(symbol) {
  return Boolean(getInstrument(symbol)?.isIndex);
}