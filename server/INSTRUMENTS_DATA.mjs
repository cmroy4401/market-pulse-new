/**
 * ============================================================================
 * FILE: server/INSTRUMENTS_DATA.mjs
 * STEP 02/16 — SPOT INSTRUMENT CATALOGUE & CANONICAL LOOKUPS
 * ============================================================================
 * Single Responsibility: In-memory spot instrument catalogue and atomic
 * snapshot replacement with grouped indices and canonical symbol/key lookups.
 *
 * Stock snapshot: 19 December 2026, taken from exchange instrument metadata.
 * It requires a separate refresh mechanism; it is not a live eligibility feed.
 * Contract metadata was used only to identify eligible stock underlyings.
 * No derivative prices or open-interest data are included in this catalogue.
 *
 * FINNIFTY and NIFTY_FIN_SERVICE are two display roles for the same spot key.
 * Only the core record enters ALL_INSTRUMENTS; sector metadata remains available.
 * Lookup by either role resolves to FINNIFTY. Consumers must map that canonical
 * quote back to the sector role where needed.
 * ============================================================================
 */

function defineInstrument(
  symbol,
  name,
  instrumentKey,
  isIndex = false
) {
  return Object.freeze({
    symbol,
    name,
    instrumentKey,
    isIndex,
  });
}

// 1. CORE BENCHMARK INDICES (6)

export const TRACKED_INDICES = Object.freeze([
  defineInstrument(
    'NIFTY',
    'Nifty 50',
    'NSE_INDEX|Nifty 50',
    true
  ),

  defineInstrument(
    'BANKNIFTY',
    'Bank Nifty',
    'NSE_INDEX|Nifty Bank',
    true
  ),

  defineInstrument(
    'FINNIFTY',
    'Nifty Financial Services',
    'NSE_INDEX|Nifty Fin Service',
    true
  ),

  defineInstrument(
    'MIDCPNIFTY',
    'Nifty Midcap Select',
    'NSE_INDEX|NIFTY MID SELECT',
    true
  ),

  defineInstrument(
    'SENSEX',
    'Sensex',
    'BSE_INDEX|SENSEX',
    true
  ),

  defineInstrument(
    'INDIAVIX',
    'India VIX',
    'NSE_INDEX|India VIX',
    true
  ),
]);

// 2. SECTOR AND THEMATIC INDICES CURRENTLY USED BY THIS PROJECT (22)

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
  defineInstrument('NIFTY_FIN_SERVICE', 'Nifty Financial Services', 'NSE_INDEX|Nifty Fin Service', true),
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

// 3. STATIC F&O UNDERLYING SNAPSHOT
//
// This list is a dated bootstrap snapshot, not a live eligibility feed.
// A separate coordinator must refresh and validate the official universe.

export let TRACKED_STOCKS = Object.freeze([
  defineInstrument('360ONE', '360 ONE WAM LIMITED', 'NSE_EQ|INE466L01038'),
  defineInstrument('ABB', 'ABB INDIA LIMITED', 'NSE_EQ|INE117A01022'),
  defineInstrument('ABCAPITAL', 'ADITYA BIRLA CAPITAL LTD.', 'NSE_EQ|INE674K01013'),
  defineInstrument('ACUTAAS', 'ACUTAAS CHEMICALS LIMITED', 'NSE_EQ|INE00FF01025'),
  defineInstrument('ADANIENSOL', 'ADANI ENERGY SOLUTION LTD', 'NSE_EQ|INE931S01010'),
  defineInstrument('ADANIENT', 'ADANI ENTERPRISES LIMITED', 'NSE_EQ|INE423A01024'),
  defineInstrument('ADANIGREEN', 'ADANI GREEN ENERGY LTD', 'NSE_EQ|INE364U01010'),
  defineInstrument('ADANIPORTS', 'ADANI PORT & SEZ LTD', 'NSE_EQ|INE742F01042'),
  defineInstrument('ADANIPOWER', 'ADANI POWER LTD', 'NSE_EQ|INE814H01029'),
  defineInstrument('ALKEM', 'ALKEM LABORATORIES LTD.', 'NSE_EQ|INE540L01014'),
  defineInstrument('AMBER', 'AMBER ENTERPRISES (I) LTD', 'NSE_EQ|INE371P01015'),
  defineInstrument('AMBUJACEM', 'AMBUJA CEMENTS LTD', 'NSE_EQ|INE079A01024'),
  defineInstrument('ANANDRATHI', 'ANAND RATHI WEALTH LTD', 'NSE_EQ|INE463V01026'),
  defineInstrument('ANGELONE', 'ANGEL ONE LIMITED', 'NSE_EQ|INE732I01021'),
  defineInstrument('APARINDS', 'APAR INDUSTRIES LTD.', 'NSE_EQ|INE372A01015'),
  defineInstrument('APLAPOLLO', 'APL APOLLO TUBES LTD', 'NSE_EQ|INE702C01027'),
  defineInstrument('APOLLOHOSP', 'APOLLO HOSPITALS ENTER. L', 'NSE_EQ|INE437A01024'),
  defineInstrument('ASHOKLEY', 'ASHOK LEYLAND LTD', 'NSE_EQ|INE208A01029'),
  defineInstrument('ASIANPAINT', 'ASIAN PAINTS LIMITED', 'NSE_EQ|INE021A01026'),
  defineInstrument('ASTRAL', 'ASTRAL LIMITED', 'NSE_EQ|INE006I01046'),
  defineInstrument('ATHERENERG', 'ATHER ENERGY LIMITED', 'NSE_EQ|INE0LEZ01016'),
  defineInstrument('AUBANK', 'AU SMALL FINANCE BANK LTD', 'NSE_EQ|INE949L01017'),
  defineInstrument('AUROPHARMA', 'AUROBINDO PHARMA LTD', 'NSE_EQ|INE406A01037'),
  defineInstrument('AXISBANK', 'AXIS BANK LIMITED', 'NSE_EQ|INE238A01034'),
  defineInstrument('BAJAJ-AUTO', 'BAJAJ AUTO LIMITED', 'NSE_EQ|INE917I01010'),
  defineInstrument('BAJAJFINSV', 'BAJAJ FINSERV LTD.', 'NSE_EQ|INE918I01026'),
  defineInstrument('BAJFINANCE', 'BAJAJ FINANCE LIMITED', 'NSE_EQ|INE296A01032'),
  defineInstrument('BANDHANBNK', 'BANDHAN BANK LIMITED', 'NSE_EQ|INE545U01014'),
  defineInstrument('BANKBARODA', 'BANK OF BARODA', 'NSE_EQ|INE028A01039'),
  defineInstrument('BANKINDIA', 'BANK OF INDIA', 'NSE_EQ|INE084A01016'),
  defineInstrument('BDL', 'BHARAT DYNAMICS LIMITED', 'NSE_EQ|INE171Z01026'),
  defineInstrument('BEL', 'BHARAT ELECTRONICS LTD', 'NSE_EQ|INE263A01024'),
  defineInstrument('BHARATFORG', 'BHARAT FORGE LTD', 'NSE_EQ|INE465A01025'),
  defineInstrument('BHARTIARTL', 'BHARTI AIRTEL LIMITED', 'NSE_EQ|INE397D01024'),
  defineInstrument('BHEL', 'BHEL', 'NSE_EQ|INE257A01026'),
  defineInstrument('BIOCON', 'BIOCON LIMITED.', 'NSE_EQ|INE376G01013'),
  defineInstrument('BLUESTARCO', 'BLUE STAR LIMITED', 'NSE_EQ|INE472A01039'),
  defineInstrument('BOSCHLTD', 'BOSCH LIMITED', 'NSE_EQ|INE323A01026'),
  defineInstrument('BPCL', 'BHARAT PETROLEUM CORP LT', 'NSE_EQ|INE029A01011'),
  defineInstrument('BRITANNIA', 'BRITANNIA INDUSTRIES LTD', 'NSE_EQ|INE216A01030'),
  defineInstrument('BSE', 'BSE LIMITED', 'NSE_EQ|INE118H01025'),
  defineInstrument('CAMS', 'COMPUTER AGE MNGT SER LTD', 'NSE_EQ|INE596I01020'),
  defineInstrument('CANBK', 'CANARA BANK', 'NSE_EQ|INE476A01022'),
  defineInstrument('CDSL', 'CENTRAL DEPO SER (I) LTD', 'NSE_EQ|INE736A01011'),
  defineInstrument('CGPOWER', 'CG POWER AND IND SOL LTD', 'NSE_EQ|INE067A01029'),
  defineInstrument('CHOLAFIN', 'CHOLAMANDALAM IN & FIN CO', 'NSE_EQ|INE121A01024'),
  defineInstrument('CIPLA', 'CIPLA LTD', 'NSE_EQ|INE059A01026'),
  defineInstrument('COALINDIA', 'COAL INDIA LTD', 'NSE_EQ|INE522F01014'),
  defineInstrument('COCHINSHIP', 'COCHIN SHIPYARD LIMITED', 'NSE_EQ|INE704P01025'),
  defineInstrument('COFORGE', 'COFORGE LIMITED', 'NSE_EQ|INE591G01025'),
  defineInstrument('COLPAL', 'COLGATE PALMOLIVE LTD.', 'NSE_EQ|INE259A01022'),
  defineInstrument('CONCOR', 'CONTAINER CORP OF IND LTD', 'NSE_EQ|INE111A01025'),
  defineInstrument('COROMANDEL', 'COROMANDEL INTERNTL. LTD', 'NSE_EQ|INE169A01031'),
  defineInstrument('CROMPTON', 'CROMPT GREA CON ELEC LTD', 'NSE_EQ|INE299U01018'),
  defineInstrument('CUB', 'CITY UNION BANK LTD', 'NSE_EQ|INE491A01021'),
  defineInstrument('CUMMINSIND', 'CUMMINS INDIA LTD', 'NSE_EQ|INE298A01020'),
  defineInstrument('DABUR', 'DABUR INDIA LTD', 'NSE_EQ|INE016A01026'),
  defineInstrument('DATAPATTNS', 'DATA PATTERNS INDIA LTD', 'NSE_EQ|INE0IX101010'),
  defineInstrument('DELHIVERY', 'DELHIVERY LIMITED', 'NSE_EQ|INE148O01028'),
  defineInstrument('DIVISLAB', 'DIVI S LABORATORIES LTD', 'NSE_EQ|INE361B01024'),
  defineInstrument('DIXON', 'DIXON TECHNO (INDIA) LTD', 'NSE_EQ|INE935N01020'),
  defineInstrument('DLF', 'DLF LIMITED', 'NSE_EQ|INE271C01023'),
  defineInstrument('DMART', 'AVENUE SUPERMARTS LIMITED', 'NSE_EQ|INE192R01011'),
  defineInstrument('DRREDDY', 'DR. REDDY S LABORATORIES', 'NSE_EQ|INE089A01031'),
  defineInstrument('EICHERMOT', 'EICHER MOTORS LTD', 'NSE_EQ|INE066A01021'),
  defineInstrument('ENRIN', 'SIEMENS ENERGY INDIA LTD', 'NSE_EQ|INE1NPP01017'),
  defineInstrument('ETERNAL', 'ETERNAL LIMITED', 'NSE_EQ|INE758T01015'),
  defineInstrument('FEDERALBNK', 'FEDERAL BANK LTD', 'NSE_EQ|INE171A01029'),
  defineInstrument('FORCEMOT', 'FORCE MOTORS LIMITED', 'NSE_EQ|INE451A01017'),
  defineInstrument('FORTIS', 'FORTIS HEALTHCARE LTD', 'NSE_EQ|INE061F01013'),
  defineInstrument('GAIL', 'GAIL (INDIA) LTD', 'NSE_EQ|INE129A01019'),
  defineInstrument('GLENMARK', 'GLENMARK PHARMACEUTICALS', 'NSE_EQ|INE935A01035'),
  defineInstrument('GMRAIRPORT', 'GMR AIRPORTS LIMITED', 'NSE_EQ|INE776C01039'),
  defineInstrument('GODFRYPHLP', 'GODFREY PHILLIPS INDIA LT', 'NSE_EQ|INE260B01028'),
  defineInstrument('GODREJCP', 'GODREJ CONSUMER PRODUCTS', 'NSE_EQ|INE102D01028'),
  defineInstrument('GODREJPROP', 'GODREJ PROPERTIES LTD', 'NSE_EQ|INE484J01027'),
  defineInstrument('GRASIM', 'GRASIM INDUSTRIES LTD', 'NSE_EQ|INE047A01021'),
  defineInstrument('GVT&D', 'GE VERNOVA T&D INDIA LTD', 'NSE_EQ|INE200A01026'),
  defineInstrument('HAL', 'HINDUSTAN AERONAUTICS LTD', 'NSE_EQ|INE066F01020'),
  defineInstrument('HAVELLS', 'HAVELLS INDIA LIMITED', 'NSE_EQ|INE176B01034'),
  defineInstrument('HCLTECH', 'HCL TECHNOLOGIES LTD', 'NSE_EQ|INE860A01027'),
  defineInstrument('HDFCAMC', 'HDFC AMC LIMITED', 'NSE_EQ|INE127D01025'),
  defineInstrument('HDFCBANK', 'HDFC BANK LTD', 'NSE_EQ|INE040A01034'),
  defineInstrument('HDFCLIFE', 'HDFC LIFE INS CO LTD', 'NSE_EQ|INE795G01014'),
  defineInstrument('HEROMOTOCO', 'HERO MOTOCORP LIMITED', 'NSE_EQ|INE158A01026'),
  defineInstrument('HINDALCO', 'HINDALCO INDUSTRIES LTD', 'NSE_EQ|INE038A01020'),
  defineInstrument('HINDPETRO', 'HINDUSTAN PETROLEUM CORP', 'NSE_EQ|INE094A01015'),
  defineInstrument('HINDUNILVR', 'HINDUSTAN UNILEVER LTD.', 'NSE_EQ|INE030A01027'),
  defineInstrument('HINDZINC', 'HINDUSTAN ZINC LIMITED', 'NSE_EQ|INE267A01025'),
  defineInstrument('HYUNDAI', 'HYUNDAI MOTOR INDIA LTD', 'NSE_EQ|INE0V6F01027'),
  defineInstrument('ICICIBANK', 'ICICI BANK LTD.', 'NSE_EQ|INE090A01021'),
  defineInstrument('ICICIGI', 'ICICI LOMBARD GIC LIMITED', 'NSE_EQ|INE765G01017'),
  defineInstrument('ICICILIFE', 'ICICI LIFE INSURANCE LTD', 'NSE_EQ|INE726G01019'),
  defineInstrument('IDEA', 'VODAFONE IDEA LIMITED', 'NSE_EQ|INE669E01016'),
  defineInstrument('IDFCFIRSTB', 'IDFC FIRST BANK LIMITED', 'NSE_EQ|INE092T01019'),
  defineInstrument('INDHOTEL', 'THE INDIAN HOTELS CO. LTD', 'NSE_EQ|INE053A01029'),
  defineInstrument('INDIANB', 'INDIAN BANK', 'NSE_EQ|INE562A01011'),
  defineInstrument('INDIGO', 'INTERGLOBE AVIATION LTD', 'NSE_EQ|INE646L01027'),
  defineInstrument('INDUSINDBK', 'INDUSIND BANK LIMITED', 'NSE_EQ|INE095A01012'),
  defineInstrument('INDUSTOWER', 'INDUS TOWERS LIMITED', 'NSE_EQ|INE121J01017'),
  defineInstrument('INFY', 'INFOSYS LIMITED', 'NSE_EQ|INE009A01021'),
  defineInstrument('INOXWIND', 'INOX WIND LIMITED', 'NSE_EQ|INE066P01011'),
  defineInstrument('IOC', 'INDIAN OIL CORP LTD', 'NSE_EQ|INE242A01010'),
  defineInstrument('IRFC', 'INDIAN RAILWAY FIN CORP L', 'NSE_EQ|INE053F01010'),
  defineInstrument('ITC', 'ITC LTD', 'NSE_EQ|INE154A01025'),
  defineInstrument('JINDALSTEL', 'JINDAL STEEL LIMITED', 'NSE_EQ|INE749A01030'),
  defineInstrument('JIOFIN', 'JIO FIN SERVICES LTD', 'NSE_EQ|INE758E01017'),
  defineInstrument('JSWENERGY', 'JSW ENERGY LIMITED', 'NSE_EQ|INE121E01018'),
  defineInstrument('JSWSTEEL', 'JSW STEEL LIMITED', 'NSE_EQ|INE019A01038'),
  defineInstrument('JUBLFOOD', 'JUBILANT FOODWORKS LTD', 'NSE_EQ|INE797F01020'),
  defineInstrument('KALYANKJIL', 'KALYAN JEWELLERS IND LTD', 'NSE_EQ|INE303R01014'),
  defineInstrument('KARURVYSYA', 'KARUR VYSYA BANK LTD', 'NSE_EQ|INE036D01028'),
  defineInstrument('KAYNES', 'KAYNES TECHNOLOGY IND LTD', 'NSE_EQ|INE918Z01012'),
  defineInstrument('KEI', 'KEI INDUSTRIES LTD.', 'NSE_EQ|INE878B01027'),
  defineInstrument('KFINTECH', 'KFIN TECHNOLOGIES LIMITED', 'NSE_EQ|INE138Y01010'),
  defineInstrument('KOTAKBANK', 'KOTAK MAHINDRA BANK LTD', 'NSE_EQ|INE237A01036'),
  defineInstrument('KPITTECH', 'KPIT TECHNOLOGIES LIMITED', 'NSE_EQ|INE04I401011'),
  defineInstrument('LAURUSLABS', 'LAURUS LABS LIMITED', 'NSE_EQ|INE947Q01028'),
  defineInstrument('LICHSGFIN', 'LIC HOUSING FINANCE LTD', 'NSE_EQ|INE115A01026'),
  defineInstrument('LICI', 'LIFE INSURA CORP OF INDIA', 'NSE_EQ|INE0J1Y01017'),
  defineInstrument('LODHA', 'LODHA DEVELOPERS LIMITED', 'NSE_EQ|INE670K01029'),
  defineInstrument('LT', 'LARSEN & TOUBRO LTD.', 'NSE_EQ|INE018A01030'),
  defineInstrument('LTF', 'L&T FINANCE LIMITED', 'NSE_EQ|INE498L01015'),
  defineInstrument('LTM', 'LTM LIMITED', 'NSE_EQ|INE214T01019'),
  defineInstrument('LUPIN', 'LUPIN LIMITED', 'NSE_EQ|INE326A01037'),
  defineInstrument('M&M', 'MAHINDRA & MAHINDRA LTD', 'NSE_EQ|INE101A01026'),
  defineInstrument('MAHABANK', 'BANK OF MAHARASHTRA', 'NSE_EQ|INE457A01014'),
  defineInstrument('MANAPPURAM', 'MANAPPURAM FINANCE LTD', 'NSE_EQ|INE522D01027'),
  defineInstrument('MANKIND', 'MANKIND PHARMA LIMITED', 'NSE_EQ|INE634S01028'),
  defineInstrument('MARICO', 'MARICO LIMITED', 'NSE_EQ|INE196A01026'),
  defineInstrument('MARUTI', 'MARUTI SUZUKI INDIA LTD.', 'NSE_EQ|INE585B01010'),
  defineInstrument('MAXHEALTH', 'MAX HEALTHCARE INS LTD', 'NSE_EQ|INE027H01010'),
  defineInstrument('MAZDOCK', 'MAZAGON DOCK SHIPBUIL LTD', 'NSE_EQ|INE249Z01020'),
  defineInstrument('MCX', 'MULTI COMMODITY EXCHANGE', 'NSE_EQ|INE745G01043'),
  defineInstrument('MFSL', 'MAX FINANCIAL SERV LTD', 'NSE_EQ|INE180A01020'),
  defineInstrument('MOTHERSON', 'SAMVRDHNA MTHRSN INTL LTD', 'NSE_EQ|INE775A01035'),
  defineInstrument('MOTILALOFS', 'MOTILAL OSWAL FIN LTD', 'NSE_EQ|INE338I01027'),
  defineInstrument('MPHASIS', 'MPHASIS LIMITED', 'NSE_EQ|INE356A01018'),
  defineInstrument('MUTHOOTFIN', 'MUTHOOT FINANCE LIMITED', 'NSE_EQ|INE414G01012'),
  defineInstrument('NAM-INDIA', 'NIPPON L I A M LTD', 'NSE_EQ|INE298J01013'),
  defineInstrument('NATIONALUM', 'NATIONAL ALUMINIUM CO LTD', 'NSE_EQ|INE139A01034'),
  defineInstrument('NAUKRI', 'INFO EDGE (I) LTD', 'NSE_EQ|INE663F01032'),
  defineInstrument('NAVINFLUOR', 'NAVIN FLUORINE INT. LTD', 'NSE_EQ|INE048G01026'),
  defineInstrument('NBCC', 'NBCC (INDIA) LIMITED', 'NSE_EQ|INE095N01031'),
  defineInstrument('NESTLEIND', 'NESTLE INDIA LIMITED', 'NSE_EQ|INE239A01024'),
  defineInstrument('NHPC', 'NHPC LTD', 'NSE_EQ|INE848E01016'),
  defineInstrument('NMDC', 'NMDC LTD.', 'NSE_EQ|INE584A01023'),
  defineInstrument('NTPC', 'NTPC LTD', 'NSE_EQ|INE733E01010'),
  defineInstrument('NYKAA', 'FSN E COMMERCE VENTURES', 'NSE_EQ|INE388Y01029'),
  defineInstrument('OBEROIRLTY', 'OBEROI REALTY LIMITED', 'NSE_EQ|INE093I01010'),
  defineInstrument('OFSS', 'ORACLE FIN SERV SOFT LTD.', 'NSE_EQ|INE881D01027'),
  defineInstrument('OIL', 'OIL INDIA LTD', 'NSE_EQ|INE274J01014'),
  defineInstrument('ONGC', 'OIL AND NATURAL GAS CORP.', 'NSE_EQ|INE213A01029'),
  defineInstrument('PAGEIND', 'PAGE INDUSTRIES LTD', 'NSE_EQ|INE761H01022'),
  defineInstrument('PATANJALI', 'PATANJALI FOODS LIMITED', 'NSE_EQ|INE619A01035'),
  defineInstrument('PAYTM', 'ONE 97 COMMUNICATIONS LTD', 'NSE_EQ|INE982J01020'),
  defineInstrument('PERSISTENT', 'PERSISTENT SYSTEMS LTD', 'NSE_EQ|INE262H01021'),
  defineInstrument('PETRONET', 'PETRONET LNG LIMITED', 'NSE_EQ|INE347G01014'),
  defineInstrument('PFC', 'POWER FIN CORP LTD.', 'NSE_EQ|INE134E01011'),
  defineInstrument('PGEL', 'PG ELECTROPLAST LTD', 'NSE_EQ|INE457L01029'),
  defineInstrument('PHOENIXLTD', 'THE PHOENIX MILLS LTD', 'NSE_EQ|INE211B01039'),
  defineInstrument('PIDILITIND', 'PIDILITE INDUSTRIES LTD', 'NSE_EQ|INE318A01026'),
  defineInstrument('PIIND', 'PI INDUSTRIES LTD', 'NSE_EQ|INE603J01030'),
  defineInstrument('PNB', 'PUNJAB NATIONAL BANK', 'NSE_EQ|INE160A01022'),
  defineInstrument('PNBHOUSING', 'PNB HOUSING FIN LTD.', 'NSE_EQ|INE572E01012'),
  defineInstrument('POLICYBZR', 'PB FINTECH LIMITED', 'NSE_EQ|INE417T01026'),
  defineInstrument('POLYCAB', 'POLYCAB INDIA LIMITED', 'NSE_EQ|INE455K01017'),
  defineInstrument('POWERGRID', 'POWER GRID CORP. LTD.', 'NSE_EQ|INE752E01010'),
  defineInstrument('POWERINDIA', 'HITACHI ENERGY INDIA LTD', 'NSE_EQ|INE07Y701011'),
  defineInstrument('PREMIERENE', 'PREMIER ENERGIES LIMITED', 'NSE_EQ|INE0BS701011'),
  defineInstrument('PRESTIGE', 'PRESTIGE ESTATE LTD', 'NSE_EQ|INE811K01011'),
  defineInstrument('RADICO', 'RADICO KHAITAN LTD', 'NSE_EQ|INE944F01028'),
  defineInstrument('RBLBANK', 'RBL BANK LIMITED', 'NSE_EQ|INE976G01028'),
  defineInstrument('RECLTD', 'REC LIMITED', 'NSE_EQ|INE020B01018'),
  defineInstrument('RELIANCE', 'RELIANCE INDUSTRIES LTD', 'NSE_EQ|INE002A01018'),
  defineInstrument('RVNL', 'RAIL VIKAS NIGAM LIMITED', 'NSE_EQ|INE415G01027'),
  defineInstrument('SAGILITY', 'SAGILITY LIMITED', 'NSE_EQ|INE0W2G01015'),
  defineInstrument('SAIL', 'STEEL AUTHORITY OF INDIA', 'NSE_EQ|INE114A01011'),
  defineInstrument('SBICARD', 'SBI CARDS & PAY SER LTD', 'NSE_EQ|INE018E01016'),
  defineInstrument('SBILIFE', 'SBI LIFE INSURANCE CO LTD', 'NSE_EQ|INE123W01016'),
  defineInstrument('SBIN', 'STATE BANK OF INDIA', 'NSE_EQ|INE062A01020'),
  defineInstrument('SHREECEM', 'SHREE CEMENT LIMITED', 'NSE_EQ|INE070A01015'),
  defineInstrument('SHRIRAMFIN', 'SHRIRAM FINANCE LIMITED', 'NSE_EQ|INE721A01047'),
  defineInstrument('SIEMENS', 'SIEMENS LTD', 'NSE_EQ|INE003A01024'),
  defineInstrument('SOLARINDS', 'SOLAR INDUSTRIES (I) LTD', 'NSE_EQ|INE343H01029'),
  defineInstrument('SONACOMS', 'SONA BLW PRECISION FRGS L', 'NSE_EQ|INE073K01018'),
  defineInstrument('SRF', 'SRF LTD', 'NSE_EQ|INE647A01010'),
  defineInstrument('SUNPHARMA', 'SUN PHARMACEUTICAL IND L', 'NSE_EQ|INE044A01036'),
  defineInstrument('SUPREMEIND', 'SUPREME INDUSTRIES LTD', 'NSE_EQ|INE195A01028'),
  defineInstrument('SUZLON', 'SUZLON ENERGY LIMITED', 'NSE_EQ|INE040H01021'),
  defineInstrument('SWIGGY', 'SWIGGY LIMITED', 'NSE_EQ|INE00H001014'),
  defineInstrument('SYRMA', 'SYRMA SGS TECHNOLOGY LTD', 'NSE_EQ|INE0DYJ01015'),
  defineInstrument('TATACONSUM', 'TATA CONSUMER PRODUCT LTD', 'NSE_EQ|INE192A01025'),
  defineInstrument('TATAELXSI', 'TATA ELXSI LIMITED', 'NSE_EQ|INE670A01012'),
  defineInstrument('TATAPOWER', 'TATA POWER CO LTD', 'NSE_EQ|INE245A01021'),
  defineInstrument('TATASTEEL', 'TATA STEEL LIMITED', 'NSE_EQ|INE081A01020'),
  defineInstrument('TCS', 'TATA CONSULTANCY SERV LT', 'NSE_EQ|INE467B01029'),
  defineInstrument('TECHM', 'TECH MAHINDRA LIMITED', 'NSE_EQ|INE669C01036'),
  defineInstrument('TIINDIA', 'TUBE INVEST OF INDIA LTD', 'NSE_EQ|INE974X01010'),
  defineInstrument('TITAN', 'TITAN COMPANY LIMITED', 'NSE_EQ|INE280A01028'),
  defineInstrument('TMPV', 'TATA MOTORS PASS VEH LTD', 'NSE_EQ|INE155A01022'),
  defineInstrument('TORNTPHARM', 'TORRENT PHARMACEUTICALS L', 'NSE_EQ|INE685A01028'),
  defineInstrument('TRENT', 'TRENT LTD', 'NSE_EQ|INE849A01020'),
  defineInstrument('TVSMOTOR', 'TVS MOTOR COMPANY LTD', 'NSE_EQ|INE494B01023'),
  defineInstrument('UJJIVANSFB', 'UJJIVAN SMALL FINANC BANK', 'NSE_EQ|INE551W01018'),
  defineInstrument('ULTRACEMCO', 'ULTRATECH CEMENT LIMITED', 'NSE_EQ|INE481G01011'),
  defineInstrument('UNIONBANK', 'UNION BANK OF INDIA', 'NSE_EQ|INE692A01016'),
  defineInstrument('UNITDSPR', 'UNITED SPIRITS LIMITED', 'NSE_EQ|INE854D01024'),
  defineInstrument('UNOMINDA', 'UNO MINDA LIMITED', 'NSE_EQ|INE405E01023'),
  defineInstrument('UPL', 'UPL LIMITED', 'NSE_EQ|INE628A01036'),
  defineInstrument('VBL', 'VARUN BEVERAGES LIMITED', 'NSE_EQ|INE200M01039'),
  defineInstrument('VEDL', 'VEDANTA LIMITED', 'NSE_EQ|INE205A01025'),
  defineInstrument('VMM', 'VISHAL MEGA MART LIMITED', 'NSE_EQ|INE01EA01019'),
  defineInstrument('VOLTAS', 'VOLTAS LTD', 'NSE_EQ|INE226A01021'),
  defineInstrument('WAAREEENER', 'WAAREE ENERGIES LIMITED', 'NSE_EQ|INE377N01017'),
  defineInstrument('WIPRO', 'WIPRO LTD', 'NSE_EQ|INE075A01022'),
  defineInstrument('YESBANK', 'YES BANK LIMITED', 'NSE_EQ|INE528G01035'),
  defineInstrument('ZYDUSLIFE', 'ZYDUS LIFESCIENCES LTD', 'NSE_EQ|INE010B01027'),
]);

// 4. ATOMICALLY REPLACEABLE CATALOGUE STATE
//
// Static records are a dated bootstrap snapshot, not a live data source.
// A separate refresh coordinator must validate official downloads, call
// replaceStockUniverse, update subscriptions, and publish freshness to clients.

let BY_SYMBOL_MAP = new Map();
let BY_KEY_MAP = new Map();

let catalogueMeta = Object.freeze({
  source: 'bundled-snapshot',
  sourceDate: '2026-12-19',
  updatedAt: null,
  revision: 0,
});

export let ALL_INSTRUMENTS = Object.freeze([]);

function buildCatalogue(stocks) {
  const records = [];
  const bySymbol = new Map();
  const byKey = new Map();

  for (
    const item of [
      ...TRACKED_INDICES,
      ...TRACKED_SECTOR_INDICES,
      ...stocks,
    ]
  ) {
    const symbol = item.symbol.toUpperCase().trim();
    const key = item.instrumentKey.toUpperCase();
    const existing = byKey.get(key);

    // Same official index has core and sector display roles.
    if (
      existing &&
      existing.symbol === 'FINNIFTY' &&
      symbol === 'NIFTY_FIN_SERVICE'
    ) {
      continue;
    }

    if (bySymbol.has(symbol) || existing) {
      throw new Error(
        `[Instruments] Duplicate symbol or key: ${symbol}`
      );
    }

    records.push(item);
    bySymbol.set(symbol, item);
    byKey.set(key, item);
    byKey.set(key.replace('|', ':'), item);
  }

  return {
    records: Object.freeze(records),
    bySymbol,
    byKey,
  };
}

function publishCatalogue(stocks, meta) {
  // Build first: failed validation leaves current state untouched.
  const next = buildCatalogue(stocks);

  TRACKED_STOCKS = stocks;
  ALL_INSTRUMENTS = next.records;
  BY_SYMBOL_MAP = next.bySymbol;
  BY_KEY_MAP = next.byKey;
  catalogueMeta = Object.freeze(meta);
}

publishCatalogue(TRACKED_STOCKS, catalogueMeta);

/**
 * Apply a previously validated official F&O stock-underlying snapshot.
 *
 * This function does not download data or verify the caller's source.
 * Consumers retaining old array references must explicitly refresh them.
 *
 * @param {Array<{symbol: string, name: string, instrumentKey: string}>} rows
 * @param {{sourceDate: string, updatedAt: number}} meta
 */
export function replaceStockUniverse(rows, meta) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error(
      '[Instruments] A non-empty stock snapshot is required.'
    );
  }

  if (
    !meta ||
    typeof meta.sourceDate !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(meta.sourceDate) ||
    !Number.isFinite(meta.updatedAt) ||
    meta.updatedAt <= 0
  ) {
    throw new Error(
      '[Instruments] Snapshot date and update timestamp are required.'
    );
  }

  const parsedDate = new Date(
    `${meta.sourceDate}T00:00:00Z`
  );

  if (
    !Number.isFinite(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== meta.sourceDate
  ) {
    throw new Error(
      '[Instruments] Invalid snapshot date.'
    );
  }

  if (meta.sourceDate < catalogueMeta.sourceDate) {
    throw new Error(
      '[Instruments] Older snapshot rejected.'
    );
  }

  const nextStocks = Object.freeze(
    rows.map((row) => {
      if (
        !row ||
        typeof row.symbol !== 'string' ||
        typeof row.name !== 'string' ||
        typeof row.instrumentKey !== 'string'
      ) {
        throw new Error(
          '[Instruments] Invalid stock record.'
        );
      }

      const symbol = row.symbol.trim().toUpperCase();
      const name = row.name.trim();
      const key = row.instrumentKey.trim();

      if (
        !/^[A-Z0-9][A-Z0-9&._-]*$/.test(symbol) ||
        !name ||
        !/^NSE_EQ\|[A-Z0-9]+$/.test(key)
      ) {
        throw new Error(
          `[Instruments] Invalid spot stock record: ${symbol}`
        );
      }

      return defineInstrument(
        symbol,
        name,
        key
      );
    })
  );

  publishCatalogue(nextStocks, {
    source: 'validated-refresh',
    sourceDate: meta.sourceDate,
    updatedAt: meta.updatedAt,
    revision: catalogueMeta.revision + 1,
  });

  return catalogueMeta;
}

/**
 * Returns metadata only.
 * Age and market-session freshness are caller policy.
 */
export function getInstrumentCatalogueStatus() {
  return catalogueMeta;
}

// Common Display / Demerger Aliases

const ALIAS_MAP = Object.freeze({
  'NIFTY 50': 'NIFTY',
  NIFTY50: 'NIFTY',
  'BANK NIFTY': 'BANKNIFTY',
  'NIFTY BANK': 'BANKNIFTY',
  'FIN NIFTY': 'FINNIFTY',
  'NIFTY FIN SERVICE': 'FINNIFTY',
  'NIFTY FINANCIAL SERVICES': 'FINNIFTY',
  NIFTY_FIN_SERVICE: 'FINNIFTY',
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
 * Resolves a query, alias, or instrument key to its canonical symbol.
 */
export function resolveInstrumentSymbol(query) {
  if (!query || typeof query !== 'string') {
    return null;
  }

  const trimmed = query.trim();

  if (!trimmed) {
    return null;
  }

  const upper = trimmed.toUpperCase();

  if (BY_SYMBOL_MAP.has(upper)) {
    return upper;
  }

  if (ALIAS_MAP[upper]) {
    return ALIAS_MAP[upper];
  }

  const byKey =
    BY_KEY_MAP.get(trimmed) ||
    BY_KEY_MAP.get(upper);

  if (byKey) {
    return byKey.symbol;
  }

  const cleaned = upper
    .replace(/^(NSE|BSE):/, '')
    .replace(/^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX)[|:]/, '')
    .replace(/\.(NS|BO)$/, '')
    .replace(/-(EQ|BE|BL|SM)$/, '')
    .trim();

  if (BY_SYMBOL_MAP.has(cleaned)) {
    return cleaned;
  }

  if (ALIAS_MAP[cleaned]) {
    return ALIAS_MAP[cleaned];
  }

  return null;
}

/**
 * Returns the catalogue instrument definition when found.
 */
export function getInstrument(symbolOrKey) {
  const sym = resolveInstrumentSymbol(symbolOrKey);

  if (sym) {
    return BY_SYMBOL_MAP.get(sym);
  }

  const trimmed =
    typeof symbolOrKey === 'string'
      ? symbolOrKey.trim()
      : '';

  return (
    BY_KEY_MAP.get(trimmed) ||
    BY_KEY_MAP.get(trimmed.toUpperCase())
  );
}

/**
 * Resolves a catalogue instrument key.
 * Catalogue freshness is handled separately.
 */
export function resolveInstrumentKey(symbolOrKey) {
  return getInstrument(symbolOrKey)?.instrumentKey || null;
}

/**
 * Checks whether a symbol belongs to the tracked indices.
 */
export function isIndexSymbol(symbol) {
  return Boolean(
    getInstrument(symbol)?.isIndex
  );
}