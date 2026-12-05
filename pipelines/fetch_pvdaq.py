import pandas as pd
import sys

def main():
    s3_path = "s3://oedi-data-lake/pvdaq/csv/pvdata/system_id=2107/year=2024/month=1/"
    print(f"Trying to fetch {s3_path}...")
    try:
        df = pd.read_csv("s3://oedi-data-lake/pvdaq/2023-system-data/2107.csv", storage_options={"anon": True}, nrows=5)
        print("Success fetching old format.")
    except Exception as e:
        print("Failed to fetch legacy format:", e)
        
    try:
        # the newer format in oedi is often partitioned by year, but let's try reading a parquet or single file.
        import s3fs
        fs = s3fs.S3FileSystem(anon=True)
        files = fs.ls("s3://oedi-data-lake/pvdaq/csv/pvdata/system_id=2107/")
        print("Files in pvdaq/csv/pvdata/system_id=2107/ :")
        print(files)
    except Exception as e:
        print("S3FS LS Error:", e)

if __name__ == "__main__":
    main()
