// src/DATA_HUB/MASTER_STOCKS.ts

import type { MasterInstrument } from './MARKET_TYPES';
import {
  getSectorForStock,
  resolveCanonicalSectorId,
} from './MASTER_SECTORS';

/**
 * Bundled server catalogue snapshot—not a live F&O universe.
 *
 * The lot values below reflect the December 2026 NSE report column.
 * They are not guaranteed to apply to every expiry.
 *
 * Runtime additions, removals and current contract metadata must be
 * synchronized through UNIVERSE_STORE and the coordinator.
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
  defineStock('360ONE', '360 ONE WAM LIMITED', 'NSE_EQ|INE466L01038', 500),
  defineStock('ABB', 'ABB INDIA LIMITED', 'NSE_EQ|INE117A01022', 125),
  defineStock('ABCAPITAL', 'ADITYA BIRLA CAPITAL LTD.', 'NSE_EQ|INE674K01013', 1550),
  defineStock('ACUTAAS', 'ACUTAAS CHEMICALS LIMITED', 'NSE_EQ|INE00FF01025', 150),
  defineStock('ADANIENSOL', 'ADANI ENERGY SOLUTION LTD', 'NSE_EQ|INE931S01010', 675),
  defineStock('ADANIENT', 'ADANI ENTERPRISES LIMITED', 'NSE_EQ|INE423A01024', 309),
  defineStock('ADANIGREEN', 'ADANI GREEN ENERGY LTD', 'NSE_EQ|INE364U01010', 600),
  defineStock('ADANIPORTS', 'ADANI PORT & SEZ LTD', 'NSE_EQ|INE742F01042', 475),
  defineStock('ADANIPOWER', 'ADANI POWER LTD', 'NSE_EQ|INE814H01029', 3550),
  defineStock('ALKEM', 'ALKEM LABORATORIES LTD.', 'NSE_EQ|INE540L01014', 125),
  defineStock('AMBER', 'AMBER ENTERPRISES (I) LTD', 'NSE_EQ|INE371P01015', 100),
  defineStock('AMBUJACEM', 'AMBUJA CEMENTS LTD', 'NSE_EQ|INE079A01024', 1200),
  defineStock('ANANDRATHI', 'ANAND RATHI WEALTH LTD', 'NSE_EQ|INE463V01026', 250),
  defineStock('ANGELONE', 'ANGEL ONE LIMITED', 'NSE_EQ|INE732I01021', 2500),
  defineStock('APARINDS', 'APAR INDUSTRIES LTD.', 'NSE_EQ|INE372A01015', 50),
  defineStock('APLAPOLLO', 'APL APOLLO TUBES LTD', 'NSE_EQ|INE702C01027', 350),
  defineStock('APOLLOHOSP', 'APOLLO HOSPITALS ENTER. L', 'NSE_EQ|INE437A01024', 125),
  defineStock('ASHOKLEY', 'ASHOK LEYLAND LTD', 'NSE_EQ|INE208A01029', 5000),
  defineStock('ASIANPAINT', 'ASIAN PAINTS LIMITED', 'NSE_EQ|INE021A01026', 250),
  defineStock('ASTRAL', 'ASTRAL LIMITED', 'NSE_EQ|INE006I01046', 425),
  defineStock('ATHERENERG', 'ATHER ENERGY LIMITED', 'NSE_EQ|INE0LEZ01016', 375),
  defineStock('AUBANK', 'AU SMALL FINANCE BANK LTD', 'NSE_EQ|INE949L01017', 500),
  defineStock('AUROPHARMA', 'AUROBINDO PHARMA LTD', 'NSE_EQ|INE406A01037', 550),
  defineStock('AXISBANK', 'AXIS BANK LIMITED', 'NSE_EQ|INE238A01034', 625),
  defineStock('BAJAJ-AUTO', 'BAJAJ AUTO LIMITED', 'NSE_EQ|INE917I01010', 75),
  defineStock('BAJAJFINSV', 'BAJAJ FINSERV LTD.', 'NSE_EQ|INE918I01026', 300),
  defineStock('BAJFINANCE', 'BAJAJ FINANCE LIMITED', 'NSE_EQ|INE296A01032', 750),
  defineStock('BANDHANBNK', 'BANDHAN BANK LIMITED', 'NSE_EQ|INE545U01014', 3600),
  defineStock('BANKBARODA', 'BANK OF BARODA', 'NSE_EQ|INE028A01039', 2925),
  defineStock('BANKINDIA', 'BANK OF INDIA', 'NSE_EQ|INE084A01016', 5200),
  defineStock('BDL', 'BHARAT DYNAMICS LIMITED', 'NSE_EQ|INE171Z01026', 425),
  defineStock('BEL', 'BHARAT ELECTRONICS LTD', 'NSE_EQ|INE263A01024', 1425),
  defineStock('BHARATFORG', 'BHARAT FORGE LTD', 'NSE_EQ|INE465A01025', 500),
  defineStock('BHARTIARTL', 'BHARTI AIRTEL LIMITED', 'NSE_EQ|INE397D01024', 475),
  defineStock('BHEL', 'BHEL', 'NSE_EQ|INE257A01026', 2625),
  defineStock('BIOCON', 'BIOCON LIMITED.', 'NSE_EQ|INE376G01013', 2500),
  defineStock('BLUESTARCO', 'BLUE STAR LIMITED', 'NSE_EQ|INE472A01039', 325),
  defineStock('BOSCHLTD', 'BOSCH LIMITED', 'NSE_EQ|INE323A01026', 25),
  defineStock('BPCL', 'BHARAT PETROLEUM CORP LT', 'NSE_EQ|INE029A01011', 1975),
  defineStock('BRITANNIA', 'BRITANNIA INDUSTRIES LTD', 'NSE_EQ|INE216A01030', 125),
  defineStock('BSE', 'BSE LIMITED', 'NSE_EQ|INE118H01025', 200),
  defineStock('CAMS', 'COMPUTER AGE MNGT SER LTD', 'NSE_EQ|INE596I01020', 825),
  defineStock('CANBK', 'CANARA BANK', 'NSE_EQ|INE476A01022', 6750),
  defineStock('CDSL', 'CENTRAL DEPO SER (I) LTD', 'NSE_EQ|INE736A01011', 475),
  defineStock('CGPOWER', 'CG POWER AND IND SOL LTD', 'NSE_EQ|INE067A01029', 850),
  defineStock('CHOLAFIN', 'CHOLAMANDALAM IN & FIN CO', 'NSE_EQ|INE121A01024', 625),
  defineStock('CIPLA', 'CIPLA LTD', 'NSE_EQ|INE059A01026', 425),
  defineStock('COALINDIA', 'COAL INDIA LTD', 'NSE_EQ|INE522F01014', 1350),
  defineStock('COCHINSHIP', 'COCHIN SHIPYARD LIMITED', 'NSE_EQ|INE704P01025', 400),
  defineStock('COFORGE', 'COFORGE LIMITED', 'NSE_EQ|INE591G01025', 475),
  defineStock('COLPAL', 'COLGATE PALMOLIVE LTD.', 'NSE_EQ|INE259A01022', 275),
  defineStock('CONCOR', 'CONTAINER CORP OF IND LTD', 'NSE_EQ|INE111A01025', 1250),
  defineStock('COROMANDEL', 'COROMANDEL INTERNTL. LTD', 'NSE_EQ|INE169A01031', 300),
  defineStock('CROMPTON', 'CROMPT GREA CON ELEC LTD', 'NSE_EQ|INE299U01018', 2150),
  defineStock('CUB', 'CITY UNION BANK LTD', 'NSE_EQ|INE491A01021', 2325),
  defineStock('CUMMINSIND', 'CUMMINS INDIA LTD', 'NSE_EQ|INE298A01020', 100),
  defineStock('DABUR', 'DABUR INDIA LTD', 'NSE_EQ|INE016A01026', 1250),
  defineStock('DATAPATTNS', 'DATA PATTERNS INDIA LTD', 'NSE_EQ|INE0IX101010', 125),
  defineStock('DELHIVERY', 'DELHIVERY LIMITED', 'NSE_EQ|INE148O01028', 2075),
  defineStock('DIVISLAB', 'DIVI S LABORATORIES LTD', 'NSE_EQ|INE361B01024', 100),
  defineStock('DIXON', 'DIXON TECHNO (INDIA) LTD', 'NSE_EQ|INE935N01020', 50),
  defineStock('DLF', 'DLF LIMITED', 'NSE_EQ|INE271C01023', 950),
  defineStock('DMART', 'AVENUE SUPERMARTS LIMITED', 'NSE_EQ|INE192R01011', 150),
  defineStock('DRREDDY', 'DR. REDDY S LABORATORIES', 'NSE_EQ|INE089A01031', 625),
  defineStock('EICHERMOT', 'EICHER MOTORS LTD', 'NSE_EQ|INE066A01021', 100),
  defineStock('ENRIN', 'SIEMENS ENERGY INDIA LTD', 'NSE_EQ|INE1NPP01017', 175),
  defineStock('ETERNAL', 'ETERNAL LIMITED', 'NSE_EQ|INE758T01015', 2425),
  defineStock('FEDERALBNK', 'FEDERAL BANK LTD', 'NSE_EQ|INE171A01029', 2500),
  defineStock('FORCEMOT', 'FORCE MOTORS LIMITED', 'NSE_EQ|INE451A01017', 25),
  defineStock('FORTIS', 'FORTIS HEALTHCARE LTD', 'NSE_EQ|INE061F01013', 775),
  defineStock('GAIL', 'GAIL (INDIA) LTD', 'NSE_EQ|INE129A01019', 3550),
  defineStock('GLENMARK', 'GLENMARK PHARMACEUTICALS', 'NSE_EQ|INE935A01035', 375),
  defineStock('GMRAIRPORT', 'GMR AIRPORTS LIMITED', 'NSE_EQ|INE776C01039', 6975),
  defineStock('GODFRYPHLP', 'GODFREY PHILLIPS INDIA LT', 'NSE_EQ|INE260B01028', 275),
  defineStock('GODREJCP', 'GODREJ CONSUMER PRODUCTS', 'NSE_EQ|INE102D01028', 500),
  defineStock('GODREJPROP', 'GODREJ PROPERTIES LTD', 'NSE_EQ|INE484J01027', 325),
  defineStock('GRASIM', 'GRASIM INDUSTRIES LTD', 'NSE_EQ|INE047A01021', 250),
  defineStock('GVT&D', 'GE VERNOVA T&D INDIA LTD', 'NSE_EQ|INE200A01026', 125),
  defineStock('HAL', 'HINDUSTAN AERONAUTICS LTD', 'NSE_EQ|INE066F01020', 150),
  defineStock('HAVELLS', 'HAVELLS INDIA LIMITED', 'NSE_EQ|INE176B01034', 500),
  defineStock('HCLTECH', 'HCL TECHNOLOGIES LTD', 'NSE_EQ|INE860A01027', 400),
  defineStock('HDFCAMC', 'HDFC AMC LIMITED', 'NSE_EQ|INE127D01025', 300),
  defineStock('HDFCBANK', 'HDFC BANK LTD', 'NSE_EQ|INE040A01034', 650),
  defineStock('HDFCLIFE', 'HDFC LIFE INS CO LTD', 'NSE_EQ|INE795G01014', 1100),
  defineStock('HEROMOTOCO', 'HERO MOTOCORP LIMITED', 'NSE_EQ|INE158A01026', 150),
  defineStock('HINDALCO', 'HINDALCO INDUSTRIES LTD', 'NSE_EQ|INE038A01020', 700),
  defineStock('HINDPETRO', 'HINDUSTAN PETROLEUM CORP', 'NSE_EQ|INE094A01015', 2025),
  defineStock('HINDUNILVR', 'HINDUSTAN UNILEVER LTD.', 'NSE_EQ|INE030A01027', 300),
  defineStock('HINDZINC', 'HINDUSTAN ZINC LIMITED', 'NSE_EQ|INE267A01025', 1225),
  defineStock('HYUNDAI', 'HYUNDAI MOTOR INDIA LTD', 'NSE_EQ|INE0V6F01027', 275),
  defineStock('ICICIBANK', 'ICICI BANK LTD.', 'NSE_EQ|INE090A01021', 700),
  defineStock('ICICIGI', 'ICICI LOMBARD GIC LIMITED', 'NSE_EQ|INE765G01017', 325),
  defineStock('ICICILIFE', 'ICICI LIFE INSURANCE LTD', 'NSE_EQ|INE726G01019', 925),
  defineStock('IDEA', 'VODAFONE IDEA LIMITED', 'NSE_EQ|INE669E01016', 71475),
  defineStock('IDFCFIRSTB', 'IDFC FIRST BANK LIMITED', 'NSE_EQ|INE092T01019', 9275),
  defineStock('INDHOTEL', 'THE INDIAN HOTELS CO. LTD', 'NSE_EQ|INE053A01029', 1000),
  defineStock('INDIANB', 'INDIAN BANK', 'NSE_EQ|INE562A01011', 1000),
  defineStock('INDIGO', 'INTERGLOBE AVIATION LTD', 'NSE_EQ|INE646L01027', 150),
  defineStock('INDUSINDBK', 'INDUSIND BANK LIMITED', 'NSE_EQ|INE095A01012', 700),
  defineStock('INDUSTOWER', 'INDUS TOWERS LIMITED', 'NSE_EQ|INE121J01017', 1700),
  defineStock('INFY', 'INFOSYS LIMITED', 'NSE_EQ|INE009A01021', 400),
  defineStock('INOXWIND', 'INOX WIND LIMITED', 'NSE_EQ|INE066P01011', 6400),
  defineStock('IOC', 'INDIAN OIL CORP LTD', 'NSE_EQ|INE242A01010', 4875),
  defineStock('IRFC', 'INDIAN RAILWAY FIN CORP L', 'NSE_EQ|INE053F01010', 5425),
  defineStock('ITC', 'ITC LTD', 'NSE_EQ|INE154A01025', 1725),
  defineStock('JINDALSTEL', 'JINDAL STEEL LIMITED', 'NSE_EQ|INE749A01030', 625),
  defineStock('JIOFIN', 'JIO FIN SERVICES LTD', 'NSE_EQ|INE758E01017', 2350),
  defineStock('JSWENERGY', 'JSW ENERGY LIMITED', 'NSE_EQ|INE121E01018', 1075),
  defineStock('JSWSTEEL', 'JSW STEEL LIMITED', 'NSE_EQ|INE019A01038', 675),
  defineStock('JUBLFOOD', 'JUBILANT FOODWORKS LTD', 'NSE_EQ|INE797F01020', 1250),
  defineStock('KALYANKJIL', 'KALYAN JEWELLERS IND LTD', 'NSE_EQ|INE303R01014', 1350),
  defineStock('KARURVYSYA', 'KARUR VYSYA BANK LTD', 'NSE_EQ|INE036D01028', 1550),
  defineStock('KAYNES', 'KAYNES TECHNOLOGY IND LTD', 'NSE_EQ|INE918Z01012', 150),
  defineStock('KEI', 'KEI INDUSTRIES LTD.', 'NSE_EQ|INE878B01027', 175),
  defineStock('KFINTECH', 'KFIN TECHNOLOGIES LIMITED', 'NSE_EQ|INE138Y01010', 575),
  defineStock('KOTAKBANK', 'KOTAK MAHINDRA BANK LTD', 'NSE_EQ|INE237A01036', 2000),
  defineStock('KPITTECH', 'KPIT TECHNOLOGIES LIMITED', 'NSE_EQ|INE04I401011', 775),
  defineStock('LAURUSLABS', 'LAURUS LABS LIMITED', 'NSE_EQ|INE947Q01028', 425),
  defineStock('LICHSGFIN', 'LIC HOUSING FINANCE LTD', 'NSE_EQ|INE115A01026', 1000),
  defineStock('LICI', 'LIFE INSURA CORP OF INDIA', 'NSE_EQ|INE0J1Y01017', 1400),
  defineStock('LODHA', 'LODHA DEVELOPERS LIMITED', 'NSE_EQ|INE670K01029', 625),
  defineStock('LT', 'LARSEN & TOUBRO LTD.', 'NSE_EQ|INE018A01030', 175),
  defineStock('LTF', 'L&T FINANCE LIMITED', 'NSE_EQ|INE498L01015', 2250),
  defineStock('LTM', 'LTM LIMITED', 'NSE_EQ|INE214T01019', 150),
  defineStock('LUPIN', 'LUPIN LIMITED', 'NSE_EQ|INE326A01037', 425),
  defineStock('M&M', 'MAHINDRA & MAHINDRA LTD', 'NSE_EQ|INE101A01026', 200),
  defineStock('MAHABANK', 'BANK OF MAHARASHTRA', 'NSE_EQ|INE457A01014', 6500),
  defineStock('MANAPPURAM', 'MANAPPURAM FINANCE LTD', 'NSE_EQ|INE522D01027', 3000),
  defineStock('MANKIND', 'MANKIND PHARMA LIMITED', 'NSE_EQ|INE634S01028', 250),
  defineStock('MARICO', 'MARICO LIMITED', 'NSE_EQ|INE196A01026', 1200),
  defineStock('MARUTI', 'MARUTI SUZUKI INDIA LTD.', 'NSE_EQ|INE585B01010', 50),
  defineStock('MAXHEALTH', 'MAX HEALTHCARE INS LTD', 'NSE_EQ|INE027H01010', 525),
  defineStock('MAZDOCK', 'MAZAGON DOCK SHIPBUIL LTD', 'NSE_EQ|INE249Z01020', 225),
  defineStock('MCX', 'MULTI COMMODITY EXCHANGE', 'NSE_EQ|INE745G01043', 225),
  defineStock('MFSL', 'MAX FINANCIAL SERV LTD', 'NSE_EQ|INE180A01020', 400),
  defineStock('MOTHERSON', 'SAMVRDHNA MTHRSN INTL LTD', 'NSE_EQ|INE775A01035', 6150),
  defineStock('MOTILALOFS', 'MOTILAL OSWAL FIN LTD', 'NSE_EQ|INE338I01027', 775),
  defineStock('MPHASIS', 'MPHASIS LIMITED', 'NSE_EQ|INE356A01018', 275),
  defineStock('MUTHOOTFIN', 'MUTHOOT FINANCE LIMITED', 'NSE_EQ|INE414G01012', 275),
  defineStock('NAM-INDIA', 'NIPPON L I A M LTD', 'NSE_EQ|INE298J01013', 625),
  defineStock('NATIONALUM', 'NATIONAL ALUMINIUM CO LTD', 'NSE_EQ|INE139A01034', 1875),
  defineStock('NAUKRI', 'INFO EDGE (I) LTD', 'NSE_EQ|INE663F01032', 550),
  defineStock('NAVINFLUOR', 'NAVIN FLUORINE INT. LTD', 'NSE_EQ|INE048G01026', 75),
  defineStock('NBCC', 'NBCC (INDIA) LIMITED', 'NSE_EQ|INE095N01031', 6500),
  defineStock('NESTLEIND', 'NESTLE INDIA LIMITED', 'NSE_EQ|INE239A01024', 500),
  defineStock('NHPC', 'NHPC LTD', 'NSE_EQ|INE848E01016', 6950),
  defineStock('NMDC', 'NMDC LTD.', 'NSE_EQ|INE584A01023', 6750),
  defineStock('NTPC', 'NTPC LTD', 'NSE_EQ|INE733E01010', 1500),
  defineStock('NYKAA', 'FSN E COMMERCE VENTURES', 'NSE_EQ|INE388Y01029', 3125),
  defineStock('OBEROIRLTY', 'OBEROI REALTY LIMITED', 'NSE_EQ|INE093I01010', 350),
  defineStock('OFSS', 'ORACLE FIN SERV SOFT LTD.', 'NSE_EQ|INE881D01027', 50),
  defineStock('OIL', 'OIL INDIA LTD', 'NSE_EQ|INE274J01014', 1400),
  defineStock('ONGC', 'OIL AND NATURAL GAS CORP.', 'NSE_EQ|INE213A01029', 2250),
  defineStock('PAGEIND', 'PAGE INDUSTRIES LTD', 'NSE_EQ|INE761H01022', 20),
  defineStock('PATANJALI', 'PATANJALI FOODS LIMITED', 'NSE_EQ|INE619A01035', 1075),
  defineStock('PAYTM', 'ONE 97 COMMUNICATIONS LTD', 'NSE_EQ|INE982J01020', 725),
  defineStock('PERSISTENT', 'PERSISTENT SYSTEMS LTD', 'NSE_EQ|INE262H01021', 125),
  defineStock('PETRONET', 'PETRONET LNG LIMITED', 'NSE_EQ|INE347G01014', 1900),
  defineStock('PFC', 'POWER FIN CORP LTD.', 'NSE_EQ|INE134E01011', 1300),
  defineStock('PGEL', 'PG ELECTROPLAST LTD', 'NSE_EQ|INE457L01029', 950),
  defineStock('PHOENIXLTD', 'THE PHOENIX MILLS LTD', 'NSE_EQ|INE211B01039', 350),
  defineStock('PIDILITIND', 'PIDILITE INDUSTRIES LTD', 'NSE_EQ|INE318A01026', 500),
  defineStock('PIIND', 'PI INDUSTRIES LTD', 'NSE_EQ|INE603J01030', 175),
  defineStock('PNB', 'PUNJAB NATIONAL BANK', 'NSE_EQ|INE160A01022', 8000),
  defineStock('PNBHOUSING', 'PNB HOUSING FIN LTD.', 'NSE_EQ|INE572E01012', 650),
  defineStock('POLICYBZR', 'PB FINTECH LIMITED', 'NSE_EQ|INE417T01026', 350),
  defineStock('POLYCAB', 'POLYCAB INDIA LIMITED', 'NSE_EQ|INE455K01017', 125),
  defineStock('POWERGRID', 'POWER GRID CORP. LTD.', 'NSE_EQ|INE752E01010', 1900),
  defineStock('POWERINDIA', 'HITACHI ENERGY INDIA LTD', 'NSE_EQ|INE07Y701011', 25),
  defineStock('PREMIERENE', 'PREMIER ENERGIES LIMITED', 'NSE_EQ|INE0BS701011', 650),
  defineStock('PRESTIGE', 'PRESTIGE ESTATE LTD', 'NSE_EQ|INE811K01011', 450),
  defineStock('RADICO', 'RADICO KHAITAN LTD', 'NSE_EQ|INE944F01028', 150),
  defineStock('RBLBANK', 'RBL BANK LIMITED', 'NSE_EQ|INE976G01028', 3175),
  defineStock('RECLTD', 'REC LIMITED', 'NSE_EQ|INE020B01018', 1575),
  defineStock('RELIANCE', 'RELIANCE INDUSTRIES LTD', 'NSE_EQ|INE002A01018', 500),
  defineStock('RVNL', 'RAIL VIKAS NIGAM LIMITED', 'NSE_EQ|INE415G01027', 1925),
  defineStock('SAGILITY', 'SAGILITY LIMITED', 'NSE_EQ|INE0W2G01015', 12000),
  defineStock('SAIL', 'STEEL AUTHORITY OF INDIA', 'NSE_EQ|INE114A01011', 4700),
  defineStock('SBICARD', 'SBI CARDS & PAY SER LTD', 'NSE_EQ|INE018E01016', 800),
  defineStock('SBILIFE', 'SBI LIFE INSURANCE CO LTD', 'NSE_EQ|INE123W01016', 375),
  defineStock('SBIN', 'STATE BANK OF INDIA', 'NSE_EQ|INE062A01020', 750),
  defineStock('SHREECEM', 'SHREE CEMENT LIMITED', 'NSE_EQ|INE070A01015', 25),
  defineStock('SHRIRAMFIN', 'SHRIRAM FINANCE LIMITED', 'NSE_EQ|INE721A01047', 825),
  defineStock('SIEMENS', 'SIEMENS LTD', 'NSE_EQ|INE003A01024', 175),
  defineStock('SOLARINDS', 'SOLAR INDUSTRIES (I) LTD', 'NSE_EQ|INE343H01029', 25),
  defineStock('SONACOMS', 'SONA BLW PRECISION FRGS L', 'NSE_EQ|INE073K01018', 1225),
  defineStock('SRF', 'SRF LTD', 'NSE_EQ|INE647A01010', 200),
  defineStock('SUNPHARMA', 'SUN PHARMACEUTICAL IND L', 'NSE_EQ|INE044A01036', 350),
  defineStock('SUPREMEIND', 'SUPREME INDUSTRIES LTD', 'NSE_EQ|INE195A01028', 175),
  defineStock('SUZLON', 'SUZLON ENERGY LIMITED', 'NSE_EQ|INE040H01021', 12700),
  defineStock('SWIGGY', 'SWIGGY LIMITED', 'NSE_EQ|INE00H001014', 1825),
  defineStock('SYRMA', 'SYRMA SGS TECHNOLOGY LTD', 'NSE_EQ|INE0DYJ01015', 325),
  defineStock('TATACONSUM', 'TATA CONSUMER PRODUCT LTD', 'NSE_EQ|INE192A01025', 550),
  defineStock('TATAELXSI', 'TATA ELXSI LIMITED', 'NSE_EQ|INE670A01012', 125),
  defineStock('TATAPOWER', 'TATA POWER CO LTD', 'NSE_EQ|INE245A01021', 1450),
  defineStock('TATASTEEL', 'TATA STEEL LIMITED', 'NSE_EQ|INE081A01020', 2750),
  defineStock('TCS', 'TATA CONSULTANCY SERV LT', 'NSE_EQ|INE467B01029', 225),
  defineStock('TECHM', 'TECH MAHINDRA LIMITED', 'NSE_EQ|INE669C01036', 1200),
  defineStock('TIINDIA', 'TUBE INVEST OF INDIA LTD', 'NSE_EQ|INE974X01010', 200),
  defineStock('TITAN', 'TITAN COMPANY LIMITED', 'NSE_EQ|INE280A01028', 175),
  defineStock('TMPV', 'TATA MOTORS PASS VEH LTD', 'NSE_EQ|INE155A01022', 1600),
  defineStock('TORNTPHARM', 'TORRENT PHARMACEUTICALS L', 'NSE_EQ|INE685A01028', 125),
  defineStock('TRENT', 'TRENT LTD', 'NSE_EQ|INE849A01020', 225),
  defineStock('TVSMOTOR', 'TVS MOTOR COMPANY LTD', 'NSE_EQ|INE494B01023', 175),
  defineStock('UJJIVANSFB', 'UJJIVAN SMALL FINANC BANK', 'NSE_EQ|INE551W01018', 8000),
  defineStock('ULTRACEMCO', 'ULTRATECH CEMENT LIMITED', 'NSE_EQ|INE481G01011', 50),
  defineStock('UNIONBANK', 'UNION BANK OF INDIA', 'NSE_EQ|INE692A01016', 4425),
  defineStock('UNITDSPR', 'UNITED SPIRITS LIMITED', 'NSE_EQ|INE854D01024', 400),
  defineStock('UNOMINDA', 'UNO MINDA LIMITED', 'NSE_EQ|INE405E01023', 550),
  defineStock('UPL', 'UPL LIMITED', 'NSE_EQ|INE628A01036', 1355),
  defineStock('VBL', 'VARUN BEVERAGES LIMITED', 'NSE_EQ|INE200M01039', 1275),
  defineStock('VEDL', 'VEDANTA LIMITED', 'NSE_EQ|INE205A01025', 1150),
  defineStock('VMM', 'VISHAL MEGA MART LIMITED', 'NSE_EQ|INE01EA01019', 4850),
  defineStock('VOLTAS', 'VOLTAS LTD', 'NSE_EQ|INE226A01021', 375),
  defineStock('WAAREEENER', 'WAAREE ENERGIES LIMITED', 'NSE_EQ|INE377N01017', 175),
  defineStock('WIPRO', 'WIPRO LTD', 'NSE_EQ|INE075A01022', 3000),
  defineStock('YESBANK', 'YES BANK LIMITED', 'NSE_EQ|INE528G01035', 31100),
  defineStock('ZYDUSLIFE', 'ZYDUS LIFESCIENCES LTD', 'NSE_EQ|INE010B01027', 450),
]);

export const STOCK_COUNT: number = MASTER_STOCKS.length;

export const ALL_STOCK_SYMBOLS: readonly string[] = Object.freeze(
  MASTER_STOCKS.map((stock) => stock.symbol)
);

export const STOCK_BY_SYMBOL: ReadonlyMap<string, MasterInstrument> = new Map(
  MASTER_STOCKS.map((stock) => [stock.symbol.toUpperCase(), stock])
);

export const STOCK_BY_KEY: ReadonlyMap<string, MasterInstrument> = (() => {
  const map = new Map<string, MasterInstrument>();

  for (const stock of MASTER_STOCKS) {
    const pipeKey = stock.instrumentKey;
    const upperPipeKey = pipeKey.toUpperCase();
    const colonKey = pipeKey.replace('|', ':');
    const upperColonKey = colonKey.toUpperCase();

    map.set(pipeKey, stock);
    map.set(upperPipeKey, stock);
    map.set(colonKey, stock);
    map.set(upperColonKey, stock);

    const separator = upperPipeKey.indexOf('|');

    if (separator >= 0) {
      const isin = upperPipeKey.slice(separator + 1);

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

  for (const stock of MASTER_STOCKS) {
    const separator = stock.instrumentKey.indexOf('|');

    if (separator >= 0) {
      const isin = stock.instrumentKey
        .slice(separator + 1)
        .toUpperCase()
        .trim();

      if (isin) {
        map.set(isin, stock);
      }
    }
  }

  return map;
})();

const EMPTY_STOCK_LIST: readonly MasterInstrument[] = Object.freeze([]);

const STOCKS_BY_SECTOR_ID: ReadonlyMap<
  string,
  readonly MasterInstrument[]
> = (() => {
  const buckets = new Map<string, MasterInstrument[]>();

  for (const stock of MASTER_STOCKS) {
    if (!stock.sectorId) continue;

    let list = buckets.get(stock.sectorId);

    if (!list) {
      list = [];
      buckets.set(stock.sectorId, list);
    }

    list.push(stock);
  }

  const frozenMap = new Map<string, readonly MasterInstrument[]>();

  buckets.forEach((list, sectorId) => {
    frozenMap.set(sectorId, Object.freeze(list));
  });

  return frozenMap;
})();

const STOCK_ALIAS_MAP: Readonly<Record<string, string>> = Object.freeze({
  ZOMATO: 'ETERNAL',
  LTIM: 'LTM',
  'MCDOWELL-N': 'UNITDSPR',
  MOTHERSUMI: 'MOTHERSON',
});

export function resolveStockSymbol(symbolOrKey: string): string | null {
  if (!symbolOrKey) return null;

  const trimmed = symbolOrKey.trim();
  if (!trimmed) return null;

  const upper = trimmed.toUpperCase();

  const byKey =
    STOCK_BY_KEY.get(trimmed) ??
    STOCK_BY_KEY.get(upper);

  if (byKey) return byKey.symbol;

  const byIsin = STOCK_BY_ISIN.get(upper);
  if (byIsin) return byIsin.symbol;

  const cleaned = upper
    .replace(/^(NSE|BSE):/, '')
    .replace(/^(NSE_EQ|BSE_EQ)[|:]/, '')
    .replace(/\.(NS|BO)$/, '')
    .replace(/-(EQ|BE|BL|SM)$/, '')
    .trim();

  if (STOCK_BY_SYMBOL.has(cleaned)) {
    return cleaned;
  }

  const cleanedIsin = STOCK_BY_ISIN.get(cleaned);
  if (cleanedIsin) {
    return cleanedIsin.symbol;
  }

  const aliased = Object.hasOwn(STOCK_ALIAS_MAP, cleaned)
    ? STOCK_ALIAS_MAP[cleaned]
    : undefined;

  if (aliased && STOCK_BY_SYMBOL.has(aliased)) {
    return aliased;
  }

  return null;
}

export function getStockBySymbol(
  symbol: string
): MasterInstrument | undefined {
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

export function getStockByIsin(
  isin: string
): MasterInstrument | undefined {
  if (!isin) return undefined;
  return STOCK_BY_ISIN.get(isin.trim().toUpperCase());
}

export function isStockSymbol(symbol: string): boolean {
  return resolveStockSymbol(symbol) !== null;
}

/**
 * Compatibility fallback only. Verify expiry-specific contract metadata
 * before using a lot size for a calculation or decision.
 */
export function getStockLotSize(symbol: string): number {
  return getStockBySymbol(symbol)?.lot ?? 1;
}

/**
 * Returns the bundled NSE_EQ key, or null for an unknown symbol.
 * Current source verification is still required.
 */
export function getStockInstrumentKey(
  symbolOrKey: string
): string | null {
  return getStockBySymbol(symbolOrKey)?.instrumentKey ?? null;
}

export function getAllStockSymbols(): readonly string[] {
  return ALL_STOCK_SYMBOLS;
}

export function getStocksBySectorId(
  sectorOrThemeId: string
): readonly MasterInstrument[] {
  const canonicalId = resolveCanonicalSectorId(sectorOrThemeId);

  if (!canonicalId) {
    return EMPTY_STOCK_LIST;
  }

  return STOCKS_BY_SECTOR_ID.get(canonicalId) ?? EMPTY_STOCK_LIST;
}