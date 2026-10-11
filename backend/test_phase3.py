"""
Phase 3 Tests: Genetic Analysis Engine

Tests for VCF parsing, quality checking, and genetic analysis.
"""

import pytest
import json
import gzip
from datetime import datetime
from vcf_parser import VCFParser, VCFQualityChecker
from genetic_analysis_engine import GeneticAnalysisEngine, create_analysis_report


# Sample VCF content for testing.
#
# Coordinates are GRCh38/hg38: GeneticAnalysisEngine matches variants on
# `position_grch38` only (see "v3.0 变更" in genetic_analysis_engine._analyze_snp),
# so a GRCh37 fixture silently matches nothing.  ACTN3 rs1815739 is at
# chr11:66,560,624 in GRCh38 - 66,328,095 is the GRCh37 coordinate and was
# wrongly stored in the panel's GRCh38 field.
SAMPLE_VCF_CONTENT = """##fileformat=VCFv4.2
##reference=GRCh38
##contig=<ID=11,length=135086622>
##contig=<ID=6,length=170805979>
##contig=<ID=7,length=159345973>
##contig=<ID=17,length=83257441>
##INFO=<ID=DP,Number=1,Type=Integer,Description="Total Depth">
##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">
##FORMAT=<ID=GQ,Number=1,Type=Integer,Description="Genotype Quality">
#CHROM	POS	ID	REF	ALT	QUAL	FILTER	INFO	FORMAT	SAMPLE1
11	66560624	rs1815739	C	T	100	PASS	DP=50	GT:GQ	0/1:30
6	159692840	rs4880	T	C	100	PASS	DP=45	GT:GQ	1/1:35
7	22726627	rs1800795	G	C	100	PASS	DP=40	GT:GQ	0/0:28
17	63488529	rs1799752	I	D	100	PASS	DP=55	GT:GQ	0/1:32
5	148826877	rs1042713	A	G	100	PASS	DP=48	GT:GQ	1/1:25
17	50198002	rs1800012	G	T	100	PASS	DP=42	GT:GQ	0/0:38
"""


@pytest.fixture
def sample_vcf_file(tmp_path):
    """Create a sample VCF file for testing."""
    vcf_file = tmp_path / "test_sample.vcf"
    vcf_file.write_text(SAMPLE_VCF_CONTENT)
    return str(vcf_file)


@pytest.fixture
def sample_vcf_gz_file(tmp_path):
    """Create a gzipped sample VCF file for testing."""
    vcf_gz_file = tmp_path / "test_sample.vcf.gz"
    with gzip.open(str(vcf_gz_file), 'wt') as f:
        f.write(SAMPLE_VCF_CONTENT)
    return str(vcf_gz_file)


@pytest.fixture
def gene_panel():
    """Load gene panel."""
    with open('gene_panel.json', 'r', encoding='utf-8') as f:
        return json.load(f)


class TestVCFParser:
    """Test VCF parsing functionality."""

    def test_parse_vcf_file(self, sample_vcf_file):
        """Test parsing a standard VCF file."""
        parser = VCFParser(sample_vcf_file)
        result = parser.parse()

        assert result['sample_count'] == 1
        assert result['variant_count'] == 6
        assert result['reference_genome'] == 'GRCh38'
        assert len(result['samples']) == 1
        assert result['samples'][0] == 'SAMPLE1'
        assert '11' in result['chromosomes']
        assert result['file_hash'] is not None

    def test_parse_vcf_gz_file(self, sample_vcf_gz_file):
        """Test parsing a gzipped VCF file."""
        parser = VCFParser(sample_vcf_gz_file)
        result = parser.parse()

        assert result['sample_count'] == 1
        assert result['variant_count'] == 6
        assert result['reference_genome'] == 'GRCh38'

    def test_get_genotype_by_rsid(self, sample_vcf_file):
        """Test retrieving genotype by rsID."""
        parser = VCFParser(sample_vcf_file)
        parser.parse()

        variant = parser.get_genotype_by_rsid('rs1815739')
        assert variant is not None
        assert variant['chrom'] == '11'
        assert variant['pos'] == 66560624
        assert variant['genotype'] == '0/1'
        assert variant['genotype_quality'] == 30
    def test_get_genotype_at_position(self, sample_vcf_file):
        """Test retrieving genotype by chromosome position."""
        parser = VCFParser(sample_vcf_file)
        parser.parse()

        variant = parser.get_genotype_at_position('11', 66560624)
        assert variant is not None
        assert variant['rsid'] == 'rs1815739'

    def test_validate_vcf(self, sample_vcf_file):
        """Test VCF validation."""
        parser = VCFParser(sample_vcf_file)
        parser.parse()

        is_valid, errors = parser.validate()
        assert is_valid
        assert len(errors) == 0


class TestVCFQualityChecker:
    """Test VCF quality assessment."""

    def test_assess_quality(self, sample_vcf_file, gene_panel):
        """Test quality assessment against gene panel."""
        parser = VCFParser(sample_vcf_file)
        parser.parse()

        target_snps = gene_panel['snps']
        checker = VCFQualityChecker(parser, target_snps)
        quality_report = checker.assess_quality()

        assert quality_report['total_targets'] == len(target_snps)
        assert quality_report['covered_targets'] == 6  # All 6 SNPs in sample
        assert quality_report['coverage_rate'] == 1.0
        assert quality_report['is_sufficient'] is True
        assert quality_report['confidence_level'] in ['高', '中等', '较低', '不足']

    def test_quality_score_calculation(self, sample_vcf_file, gene_panel):
        """Test quality score calculation logic."""
        parser = VCFParser(sample_vcf_file)
        parser.parse()

        target_snps = gene_panel['snps']
        checker = VCFQualityChecker(parser, target_snps)
        quality_report = checker.assess_quality()

        assert 0.0 <= quality_report['quality_score'] <= 1.0
        assert quality_report['quality_score'] >= 0.8


class TestGeneticAnalysisEngine:
    """Test genetic analysis engine."""

    def test_engine_initialization(self):
        """Test engine initializes with gene panel."""
        engine = GeneticAnalysisEngine('gene_panel.json')

        assert len(engine.snps) == 6
        assert 'power' in engine.categories
        assert 'endurance' in engine.categories

    def test_analyze_vcf(self, sample_vcf_file):
        """Test full VCF analysis."""
        parser = VCFParser(sample_vcf_file)
        parser.parse()

        engine = GeneticAnalysisEngine('gene_panel.json')
        results = engine.analyze_vcf(parser, 'GRCh38')

        assert 'snp_results' in results
        assert 'category_summary' in results
        assert 'overall_coverage' in results

        snp_results = results['snp_results']
        assert len(snp_results) == 6

        actn3_result = next((r for r in snp_results if r['rsid'] == 'rs1815739'), None)
        assert actn3_result is not None
        assert actn3_result['status'] == 'detected'
        assert actn3_result['user_genotype'] == 'CT'
        assert actn3_result['gene'] == 'ACTN3'
        assert actn3_result['confidence_score'] > 0.5

    def test_genotype_interpretation(self, sample_vcf_file):
        """Test genotype interpretation logic."""
        parser = VCFParser(sample_vcf_file)
        parser.parse()

        engine = GeneticAnalysisEngine('gene_panel.json')
        results = engine.analyze_vcf(parser, 'GRCh38')

        snp_results = results['snp_results']
        sod2_result = next((r for r in snp_results if r['rsid'] == 'rs4880'), None)
        assert sod2_result is not None
        assert sod2_result['user_genotype'] == 'CC'
        assert '抗氧化' in sod2_result['phenotype_conclusion']
        assert sod2_result['training_impact'] is not None
        assert len(sod2_result['recommended_actions']) > 0

    def test_category_summary(self, sample_vcf_file):
        """Test category aggregation."""
        parser = VCFParser(sample_vcf_file)
        parser.parse()

        engine = GeneticAnalysisEngine('gene_panel.json')
        results = engine.analyze_vcf(parser, 'GRCh38')

        category_summary = results['category_summary']
        assert 'power' in category_summary
        assert 'recovery' in category_summary
        assert 'injury_risk' in category_summary

        for category, stats in category_summary.items():
            assert 'total' in stats
            assert 'detected' in stats
            assert 'high_quality' in stats

    def test_training_recommendations(self, sample_vcf_file):
        """Test training recommendation generation."""
        parser = VCFParser(sample_vcf_file)
        parser.parse()

        engine = GeneticAnalysisEngine('gene_panel.json')
        analysis_results = engine.analyze_vcf(parser, 'GRCh38')
        recommendations = engine.generate_training_recommendations(analysis_results)

        assert 'category_traits' in recommendations
        assert 'injury_alerts' in recommendations
        assert 'overall_profile' in recommendations

        profile = recommendations['overall_profile']
        assert 'strengths' in profile
        assert 'considerations' in profile
        assert 'training_focus' in profile

    def test_injury_alerts(self, sample_vcf_file):
        """Test injury risk alert generation."""
        parser = VCFParser(sample_vcf_file)
        parser.parse()

        engine = GeneticAnalysisEngine('gene_panel.json')
        analysis_results = engine.analyze_vcf(parser, 'GRCh38')
        recommendations = engine.generate_training_recommendations(analysis_results)

        snp_results = analysis_results['snp_results']
        col1a1_result = next((r for r in snp_results if r['rsid'] == 'rs1800012'), None)
        assert col1a1_result is not None
        assert isinstance(recommendations['injury_alerts'], list)

    def test_confidence_scoring(self, sample_vcf_file):
        """Test confidence score calculation."""
        parser = VCFParser(sample_vcf_file)
        parser.parse()

        engine = GeneticAnalysisEngine('gene_panel.json')
        results = engine.analyze_vcf(parser, 'GRCh38')

        snp_results = results['snp_results']
        snp_result = snp_results[0]
        assert snp_result['status'] == 'detected'
        assert 0.0 <= snp_result['confidence_score'] <= 1.0
        assert 'data_quality' in snp_result
        assert 'quality_score' in snp_result['data_quality']
        assert 'evidence' in snp_result
        assert 'strength' in snp_result['evidence']


class TestReportGeneration:
    """Test report generation functionality."""

    def test_create_analysis_report(self, sample_vcf_file):
        """Test complete report creation."""
        parser = VCFParser(sample_vcf_file)
        parser.parse()

        engine = GeneticAnalysisEngine('gene_panel.json')
        analysis_results = engine.analyze_vcf(parser, 'GRCh38')
        recommendations = engine.generate_training_recommendations(analysis_results)

        user_info = {
            'user_id': 'test_user_123',
            'reference_genome': 'GRCh38'
        }
        report = create_analysis_report(analysis_results, recommendations, user_info)

        assert report['user_id'] == 'test_user_123'
        assert report['reference_genome'] == 'GRCh38'
        assert report['panel_version'] == '1.0.0'
        assert 'generated_at' in report
        assert 'summary' in report
        assert 'snp_results' in report
        assert 'training_recommendations' in report
        assert 'limitations' in report

        # Check summary
        summary = report['summary']
        assert summary['total_snps_analyzed'] == 6
        assert summary['snps_detected'] == 6
        assert summary['coverage_rate'] == 1.0


class TestEdgeCases:
    """Test edge cases and error handling."""

    def test_missing_snp_handling(self):
        """Absent sites in a variant-only call set become inferred hom-ref calls.

        The fixture below writes a single variant and no ``0/0`` record, which is
        exactly the shape of a GATK/GIAB hard-filtered whole-genome VCF: the
        other five panel sites simply match the reference.  They must be reported
        as ``inferred_hom_ref`` (a usable genotype) rather than as a data-quality
        failure.
        """
        # Create VCF with only 1 SNP
        limited_vcf_content = """##fileformat=VCFv4.2
##reference=GRCh38
#CHROM	POS	ID	REF	ALT	QUAL	FILTER	INFO	FORMAT	SAMPLE1
11	66560624	rs1815739	C	T	100	PASS	DP=50	GT:GQ	0/1:30
"""
        import tempfile
        with tempfile.NamedTemporaryFile(mode='w', suffix='.vcf', delete=False) as f:
            f.write(limited_vcf_content)
            temp_file = f.name

        try:
            parser = VCFParser(temp_file)
            parser.parse()

            engine = GeneticAnalysisEngine('gene_panel.json')
            results = engine.analyze_vcf(parser, 'GRCh38')

            # Should have results for all SNPs, with the absent ones resolved.
            assert len(results['snp_results']) == 6
            assert results['callset_kind'] == 'variant_only'

            statuses = [r['status'] for r in results['snp_results']]
            assert statuses.count('detected') == 1
            assert statuses.count('inferred_hom_ref') == 5
            assert results['overall_coverage']['coverage_rate'] == 1.0

            actn3 = next(r for r in results['snp_results'] if r['rsid'] == 'rs1815739')
            assert actn3['user_genotype'] == 'CT'

            sod2 = next(r for r in results['snp_results'] if r['rsid'] == 'rs4880')
            assert sod2['status'] == 'inferred_hom_ref'
            assert sod2['user_genotype'] == 'TT'  # panel ref allele
        finally:
            import os
            os.unlink(temp_file)

    def test_low_quality_genotype(self):
        """Test handling of low quality genotypes."""
        low_quality_vcf = """##fileformat=VCFv4.2
##reference=GRCh38
#CHROM	POS	ID	REF	ALT	QUAL	FILTER	INFO	FORMAT	SAMPLE1
11	66560624	rs1815739	C	T	10	LowQual	DP=5	GT:GQ	0/1:5
"""
        import tempfile
        with tempfile.NamedTemporaryFile(mode='w', suffix='.vcf', delete=False) as f:
            f.write(low_quality_vcf)
            temp_file = f.name

        try:
            parser = VCFParser(temp_file)
            parser.parse()

            engine = GeneticAnalysisEngine('gene_panel.json')
            results = engine.analyze_vcf(parser, 'GRCh38')

            actn3_result = next((r for r in results['snp_results'] if r['rsid'] == 'rs1815739'), None)
            assert actn3_result is not None
            assert actn3_result['status'] == 'detected'

            # Confidence should be lower due to low GQ
            assert actn3_result['confidence_score'] < 0.7
            assert actn3_result['data_quality']['quality_score'] < 0.7
        finally:
            import os
            os.unlink(temp_file)


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
