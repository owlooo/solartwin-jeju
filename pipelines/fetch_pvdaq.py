"""
Download and inspect PVDAQ 2107 (DOE Solar Data Prize 2023) actual data from OEDI S3.
Target: 2024 and 2025 actual measured data.
"""
import os
import s3fs
import pandas as pd

BASE_S3 = "s3://oedi-data-lake/pvdaq/2023-solar-data-prize/2107_OEDI"
LOCAL_DIR = os.path.join("data", "raw", "pvdaq_2107")

def fetch_and_inspect():
    fs = s3fs.S3FileSystem(anon=True)
    os.makedirs(LOCAL_DIR, exist_ok=True)
    
    files_to_download = [
        "2107_electrical_data_2024.csv",
        "2107_electrical_data_2025.csv",
        "2107_irradiance_data_2024.csv",
        "2107_irradiance_15m_data_2025.csv",
        "2107_meter_15m_data_2024.csv",
        "2107_meter_15m_data_2025.csv",
    ]
    
    print(f"Downloading PVDAQ 2107 dataset to {LOCAL_DIR}...")
    summary = []
    
    for filename in files_to_download:
        s3_path = f"{BASE_S3}/data/{filename}"
        local_path = os.path.join(LOCAL_DIR, filename)
        
        if not os.path.exists(local_path):
            print(f"Downloading {filename} from S3...")
            fs.get(s3_path, local_path)
            print(f"Downloaded {filename} ({os.path.getsize(local_path) / 1024 / 1024:.2f} MB)")
        else:
            print(f"Found local {filename} ({os.path.getsize(local_path) / 1024 / 1024:.2f} MB)")
        
        # Read header and metadata
        df = pd.read_csv(local_path)
        row_count = len(df)
        time_col = "measured_on" if "measured_on" in df.columns else df.columns[0]
        start_time = df[time_col].iloc[0]
        end_time = df[time_col].iloc[-1]
        cols = list(df.columns)
        
        summary.append({
            "file": filename,
            "rows": row_count,
            "start": start_time,
            "end": end_time,
            "cols_count": len(cols),
            "sample_cols": cols[:5]
        })
        print(f" -> {filename}: {row_count:,} rows | Period: {start_time} ~ {end_time} | {len(cols)} cols")

    return summary

if __name__ == "__main__":
    fetch_and_inspect()
