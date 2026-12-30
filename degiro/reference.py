"""Static reference tables: benchmarks, exchanges, regions."""

# Assumed annual EUR short rate, used for the Sharpe ratio and Jensen's alpha.
RISK_FREE_RATE = 0.02

# Name -> Yahoo ticker. The first three get their own button on the dashboard.
# MSCI ACWI and STOXX 600 are index funds, because Yahoo reports their dividends.
BENCHMARKS = {
    "MSCI ACWI": "ACWI",
    "S&P 500": "^SP500TR",
    "STOXX 600": "EXSA.DE",
    "Nasdaq 100": "^NDX",
    "AEX": "^AEX",
    "ATX": "^ATX",
    "BEL 20": "^BFX",
    "CAC 40": "^FCHI",
    "DAX": "^GDAXI",
    "FTSE 100": "^FTSE",
    "FTSE MIB": "FTSEMIB.MI",
    "ISEQ": "^ISEQ",
    "OBX": "OBX.OL",
    "OMX Copenhagen 25": "^OMXC25",
    "OMX Helsinki 25": "^OMXH25",
    "OMX Stockholm 30": "^OMX",
    "PSI 20": "PSI20.LS",
    "SMI": "^SSMI",
    "TA 125": "^TA125.TA",
}
# Indices that already include dividends themselves.
TOTAL_RETURN_INDICES = {"S&P 500", "DAX", "OBX"}
MARKET_BENCHMARK = "MSCI ACWI"  # reference for beta, unless another is chosen

# Yahoo exchange code -> (name, city, latitude, longitude)
_NEW_YORK = ("New York", 40.7069, -74.0113)
_LONDON = ("London", 51.5155, -0.0922)
_ZURICH = ("Zurich", 47.3769, 8.5417)
_FRANKFURT = ("Frankfurt", 50.1109, 8.6821)
_OSLO = ("Oslo", 59.9139, 10.7522)
_DUBLIN = ("Dublin", 53.3498, -6.2603)
_TORONTO = ("Toronto", 43.6511, -79.3832)
_TOKYO = ("Tokyo", 35.6762, 139.6503)
EXCHANGES = {
    "NMS": ("Nasdaq", *_NEW_YORK),
    "NGM": ("Nasdaq", *_NEW_YORK),
    "NCM": ("Nasdaq", *_NEW_YORK),
    "NYQ": ("NYSE", *_NEW_YORK),
    "PCX": ("NYSE Arca", *_NEW_YORK),
    "ASE": ("NYSE American", *_NEW_YORK),
    "BTS": ("Cboe BZX", *_NEW_YORK),
    "PNK": ("OTC Markets", *_NEW_YORK),
    "OQX": ("OTC Markets", *_NEW_YORK),
    "AMS": ("Euronext Amsterdam", "Amsterdam", 52.3702, 4.8952),
    "PAR": ("Euronext Paris", "Paris", 48.8566, 2.3522),
    "BRU": ("Euronext Brussels", "Brussels", 50.8503, 4.3517),
    "LIS": ("Euronext Lisbon", "Lisbon", 38.7223, -9.1393),
    "DUB": ("Euronext Dublin", *_DUBLIN),
    "ISE": ("Euronext Dublin", *_DUBLIN),
    "OSL": ("Euronext Oslo", *_OSLO),
    "MIL": ("Borsa Italiana", "Milan", 45.4642, 9.19),
    "GER": ("Xetra", *_FRANKFURT),
    "FRA": ("Frankfurt Stock Exchange", *_FRANKFURT),
    "DUS": ("Börse Düsseldorf", "Düsseldorf", 51.2277, 6.7735),
    "BER": ("Börse Berlin", "Berlin", 52.52, 13.405),
    "STU": ("Börse Stuttgart", "Stuttgart", 48.7758, 9.1829),
    "MUN": ("Börse München", "Munich", 48.1351, 11.582),
    "HAM": ("Börse Hamburg", "Hamburg", 53.5511, 9.9937),
    "LSE": ("London Stock Exchange", *_LONDON),
    "IOB": ("London Stock Exchange", *_LONDON),
    "CXE": ("Cboe Europe", *_LONDON),
    "MCE": ("Bolsa de Madrid", "Madrid", 40.4168, -3.7038),
    "EBS": ("SIX Swiss Exchange", *_ZURICH),
    "SWX": ("SIX Swiss Exchange", *_ZURICH),
    "VIE": ("Wiener Börse", "Vienna", 48.2082, 16.3738),
    "CPH": ("Nasdaq Copenhagen", "Copenhagen", 55.6761, 12.5683),
    "STO": ("Nasdaq Stockholm", "Stockholm", 59.3293, 18.0686),
    "HEL": ("Nasdaq Helsinki", "Helsinki", 60.1699, 24.9384),
    "ICE": ("Nasdaq Iceland", "Reykjavik", 64.1466, -21.9426),
    "WSE": ("Warsaw Stock Exchange", "Warsaw", 52.2297, 21.0122),
    "PRA": ("Prague Stock Exchange", "Prague", 50.0755, 14.4378),
    "ATH": ("Athens Stock Exchange", "Athens", 37.9838, 23.7275),
    "TOR": ("Toronto Stock Exchange", *_TORONTO),
    "VAN": ("TSX Venture Exchange", *_TORONTO),
    "HKG": ("Hong Kong Stock Exchange", "Hong Kong", 22.3193, 114.1694),
    "JPX": ("Tokyo Stock Exchange", *_TOKYO),
    "ASX": ("Australian Securities Exchange", "Sydney", -33.8688, 151.2093),
    "SES": ("Singapore Exchange", "Singapore", 1.3521, 103.8198),
    "MEX": ("Bolsa Mexicana", "Mexico City", 19.4326, -99.1332),
    "SAO": ("B3", "São Paulo", -23.5505, -46.6333),
}

# Yahoo's fund sector keys -> the names Yahoo uses for companies.
FUND_SECTORS = {
    "realestate": "Real Estate",
    "consumer_cyclical": "Consumer Cyclical",
    "basic_materials": "Basic Materials",
    "consumer_defensive": "Consumer Defensive",
    "technology": "Technology",
    "communication_services": "Communication Services",
    "financial_services": "Financial Services",
    "utilities": "Utilities",
    "industrials": "Industrials",
    "energy": "Energy",
    "healthcare": "Healthcare",
}

# Lower bound in EUR -> label, largest first.
MARKET_CAP_BUCKETS = [
    (200e9, "Mega cap (> €200B)"),
    (10e9, "Large cap (€10B – €200B)"),
    (2e9, "Mid cap (€2B – €10B)"),
    (300e6, "Small cap (€300M – €2B)"),
    (0, "Micro cap (< €300M)"),
]

_CONTINENTS = {
    "Europe": (
        "Austria, Belgium, Bulgaria, Croatia, Cyprus, Czechia, Czech Republic, Denmark, "
        "Estonia, Finland, France, Germany, Greece, Guernsey, Hungary, Iceland, Ireland, "
        "Isle of Man, Italy, Jersey, Latvia, Liechtenstein, Lithuania, Luxembourg, Malta, "
        "Monaco, Netherlands, Norway, Poland, Portugal, Romania, Serbia, Slovakia, "
        "Slovenia, Spain, Sweden, Switzerland, Ukraine, United Kingdom"
    ),
    "North America": "Bahamas, Bermuda, Canada, Cayman Islands, Mexico, Puerto Rico, United States",
    "South America": "Argentina, Brazil, Chile, Colombia, Peru, Uruguay",
    "Asia": (
        "China, Hong Kong, India, Indonesia, Israel, Japan, Kazakhstan, Malaysia, "
        "Philippines, Qatar, Saudi Arabia, Singapore, South Korea, Taiwan, Thailand, "
        "Turkey, United Arab Emirates, Vietnam"
    ),
    "Oceania": "Australia, New Zealand",
    "Africa": "Egypt, Kenya, Morocco, Nigeria, South Africa",
}
CONTINENT_BY_COUNTRY = {
    country: continent
    for continent, countries in _CONTINENTS.items()
    for country in countries.split(", ")
}
