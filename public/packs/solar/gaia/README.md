# Gaia DR3 source catalogue

Open [the catalogue](index.html) through Orbcraft's static server at `/packs/solar/gaia/index.html`. Search by source ID prefix or select a field and browse 50 sources per page. [The manifest](manifest.json) records all 11 cone selections, original ADQL, retrieval timestamps, input SHA-256 digests, row-count evidence and nonzero pairwise overlaps. Field indices are zero-based.

The [data](sources.json) contain one row per Gaia DR3 source ID. The array order follows `columns` in the manifest. The last column lists every field containing that source. Numeric values retain their original decimal text, including signed parallaxes and IDs above JavaScript's safe integer range. JSON null represents a blank input cell or a column absent from the source's snapshots. See each field's column list for the distinction. Counts describe these magnitude-limited snapshots. Sources in the Pleiades, Praesepe and Orion selections are sky-position matches and may include foreground or background objects.

| Column | Meaning | Unit |
| --- | --- | --- |
| source_id | Gaia DR3 identifier, scoped to this release | decimal string |
| ref_epoch | Astrometric reference epoch J2016.0 | Julian year, TCB |
| ra, dec | Barycentric ICRS right ascension and declination | deg |
| ra_error, dec_error | Standard errors in RA × cos(dec) and declination | mas |
| parallax, parallax_error | Parallax and standard error | mas |
| pmra, pmdec | Proper motion in RA × cos(dec) and declination | mas/Julian year |
| pmra_error, pmdec_error | Proper-motion standard errors | mas/Julian year |
| *_corr | Correlation coefficients for the named pair of fitted parameters | dimensionless |
| astrometric_params_solved | Astrometric solution bit mask, commonly 3, 31 or 95 | dimensionless |
| ruwe | Renormalised unit weight error | dimensionless |
| phot_g_mean_mag | Mean Gaia G-band magnitude | mag |
| bp_rp | Gaia BP − RP colour | mag |
| radial_velocity, radial_velocity_error | Barycentric radial velocity and reported uncertainty | km/s |
| pseudocolour, pseudocolour_error | Astrometrically estimated effective wavenumber and standard error | μm⁻¹ |
| fields | Snapshot membership indices | index array |

Gaia DR3 uses observations collected from 25 July 2014 through 28 May 2017. J2016.0 is the reference epoch of the astrometric solution. The TAP retrieval timestamps refer to the archived snapshots. Coordinates have undergone no propagation, and the published precision reflects the input text. Use the reported uncertainties and ESA documentation when interpreting measurements.

Data from the ESA Gaia mission, processed by the Gaia Data Processing and Analysis Consortium (DPAC). See the [ESA data model](https://gea.esac.esa.int/archive/documentation/GDR3/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html), [release documentation](https://gea.esac.esa.int/archive/documentation/GDR3/) and [credit and citation instructions](https://gea.esac.esa.int/archive/documentation/GDR3/Miscellaneous/sec_credit_and_citation_instructions/). Cite Gaia Collaboration et al. [The Gaia mission](https://doi.org/10.1051/0004-6361/201629272) and [Gaia DR3](https://doi.org/10.1051/0004-6361/202243940).

Rebuild and validate with `rtk proxy python build.py D:/repo/solar/public/data/gaia` from this directory. The build checks input hashes, counts, shared-cell equality and the round trip from every original CSV cell and field membership to the public JSON.

## 中文说明

打开[查询页](index.html)，输入源编号前缀或选择视场，每页可查看 50 个源。11 个视场的 83,739 行观测目录记录按 Gaia DR3 源编号归并为 73,160 个源。同一源保留所有视场归属。视场内的源可能位于星团前景或背景。

赤经与赤纬采用 ICRS，单位为度，参考历元为 J2016.0（TCB）。视差及其标准误差以毫角秒计，自行以毫角秒每儒略年计，径向速度以千米每秒计。G 波段星等和 BP − RP 颜色以星等计。原表中的负视差和数字精度均保留。空值的具体含义可通过各视场的原始列清单核对。[来源、查询条件和覆盖清单](manifest.json)
